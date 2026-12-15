import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { migrate } from "../src/infrastructure/database/migrate";
import { platformPerform } from "../src/features/platform/service";
import { performConsoleAction, consoleActionSchema } from "../src/features/admin/console";
import type { DB } from "../src/infrastructure/database/db";
import { onboardingInput } from "./support/onboarding";

const ADMIN = "oidc:admin";
const CLIENT = "oidc:client";

test("super admin : suspendre et rétablir l'accès d'une organisation", async () => {
  const db = new PGlite();
  try {
    await db.exec(await readFile("database/migrations/001_core.sql", "utf8"));
    await migrate(db);
    await db.exec(
      "CREATE ROLE suspension_app NOLOGIN; GRANT USAGE ON SCHEMA public,app TO suspension_app; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO suspension_app; GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO suspension_app; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO suspension_app;",
    );
    const as = <T>(who: string, fn: (tx: DB) => Promise<T>) =>
      db.transaction(async (tx) => {
        await tx.exec("SET LOCAL ROLE suspension_app");
        await tx.query("SELECT set_config('app.user_id',$1,true)", [who]);
        return fn(tx);
      });
    const value = async <T>(who: string, sql: string, params: unknown[] = []) =>
      as(who, async (tx) => (await tx.query<{ v: T }>(sql, params)).rows[0].v);
    const admin = { id: ADMIN, name: "Mat", role: "SUPER_ADMIN" as const, email: "mat75.deff@gmail.com" };
    const act = (input: unknown) => as(ADMIN, (tx) => performConsoleAction(tx, admin as never, consoleActionSchema.parse(input)));
    const onboard = (who: string, name: string) =>
      as(who, (tx) =>
        platformPerform(tx, { id: who, name, role: "OWNER" }, {
          action: "onboard", organization: name, restaurant: `${name} boutique`, ...onboardingInput(),
        }),
      ) as Promise<{ organization: string; restaurant: string }>;

    await as(ADMIN, (tx) => tx.query("SELECT app.ensure_profile($1,'Mat','mat75.deff@gmail.com')", [ADMIN]));
    await as(CLIENT, (tx) => tx.query("SELECT app.ensure_profile($1,'Client','client@example.test')", [CLIENT]));
    const client = await onboard(CLIENT, "Chez le client");
    const mine = await onboard(ADMIN, "Studio Mat");

    const canSee = () => value<number>(CLIENT, "SELECT count(*)::int AS v FROM restaurants WHERE id=$1", [client.restaurant]);
    assert.equal(await canSee(), 1);

    // Seul un super admin peut suspendre.
    await assert.rejects(
      as(CLIENT, (tx) => tx.query("SELECT app.admin_set_organization_status($1,'suspended')", [client.organization])),
      /Super Admin requis/,
    );

    // Suspension : plus aucun accès, et pas de nouvelle organisation pour contourner.
    const done = await act({ type: "setOrganizationStatus", organizationId: client.organization, status: "suspended" });
    assert.equal(done.message, "Accès de l'organisation suspendu.");
    assert.equal(await canSee(), 0);
    assert.equal(await value<boolean>(CLIENT, "SELECT app.org_member($1) AS v", [client.organization]), false);
    await assert.rejects(onboard(CLIENT, "Deuxième essai"), /Compte suspendu/);

    // L'organisation d'un super admin est protégée.
    await assert.rejects(
      act({ type: "setOrganizationStatus", organizationId: mine.organization, status: "suspended" }),
      /appartenant à un Super Admin/,
    );

    // Rétablissement : l'accès revient, les données sont intactes.
    await act({ type: "setOrganizationStatus", organizationId: client.organization, status: "active" });
    assert.equal(await canSee(), 1);

    const actions = (await db.query<{ action: string }>(
      "SELECT action FROM admin_grant_journal WHERE organization_id=$1 ORDER BY id", [client.organization],
    )).rows.map((r) => r.action);
    assert.deepEqual(actions, ["organization_suspended", "organization_active"]);

    // Statut inconnu refusé par le schéma.
    assert.throws(() => consoleActionSchema.parse({ type: "setOrganizationStatus", organizationId: "x", status: "archived" }));
  } finally {
    await db.close();
  }
});
