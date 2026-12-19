import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DB } from "@/infrastructure/database/db";
import {
  siteActivity,
  initializeSite,
  platformPerform,
} from "@/features/platform/service";

const name = z.string().trim().min(2).max(150);
const id = z.string().min(1).max(200);
export const accountActions = [
  z.object({
    type: z.literal("rename"),
    profileId: id,
    organizationId: id,
    name,
  }),
  z.object({
    type: z.literal("provision"),
    profileId: id,
    name,
    organization: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("new"), name }),
      z.object({ kind: z.literal("existing"), id }),
    ]),
    activity: siteActivity,
  }),
] as const;

// Runs inside authenticated()'s transaction. Authorize and journal as the
// operator, then scope only the creation to the future owner.
export async function manageAccount(
  db: DB,
  input: z.infer<(typeof accountActions)[number]>,
) {
  const pid = input.profileId;
  const oid =
    input.type === "rename"
      ? input.organizationId
      : input.organization.kind === "existing"
        ? input.organization.id
        : null;
  await db.query("SELECT app.admin_account_change($1,$2,$3,$4)", [
    pid,
    oid,
    input.type,
    input.name,
  ]);
  if (input.type === "rename")
    return { ok: true, message: "Organisation renommée." };

  const previous = (
    await db.query<{ id: string }>("SELECT app.user_id() AS id")
  ).rows[0].id;
  await db.query("SELECT set_config('app.user_id',$1,true)", [pid]);
  if (input.organization.kind === "new") {
    const org = randomUUID(),
      site = randomUUID();
    await db.query("SELECT app.bootstrap_organization($1,$2,$3,$4)", [
      org,
      input.organization.name,
      site,
      input.name,
    ]);
    await db.query("SELECT app.start_organization_trial($1)", [org]);
    await db.query(
      "UPDATE organizations SET created_by=$2,first_restaurant_id=$3,requested_plan=39 WHERE id=$1",
      [org, pid, site],
    );
    await initializeSite(db, site, input.activity);
  } else {
    await platformPerform(
      db,
      { id: pid, name: pid, role: "OWNER" },
      {
        action: "restaurant",
        organization: oid,
        name: input.name,
        activity: input.activity,
      },
    );
  }
  await db.query("SELECT set_config('app.user_id',$1,true)", [previous]);
  return { ok: true, message: "Établissement créé pour ce compte." };
}
