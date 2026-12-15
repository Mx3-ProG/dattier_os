import { z } from "zod";
import { one, type DB } from "@/infrastructure/database/db";
import type { Actor } from "@/infrastructure/auth/session";
import { compareMigrations, type MigrationInventory } from "@/infrastructure/database/migrate";
import { addonCatalog, monthlyAddonIds } from "@/features/addons/catalog";
import { assertSuperAdmin } from "./service";

/* Console Super Admin : tous les comptes, organisations et établissements,
   plan et modules offerts sans paiement. Les droits sont vérifiés deux fois :
   ici (e-mail désigné) et en base (app.require_platform_admin). */

export type DirectoryAccount = {
  id: string;
  name: string;
  email: string | null;
  status: string;
  platformAdmin: boolean;
  organizations: { id: string; role: string }[];
  restaurants: { id: string; role: string }[];
};
export type DirectoryRestaurant = {
  id: string;
  name: string;
  industry: string | null;
  trade: string | null;
  members: number;
  installed: string[];
  grants: { id: string; source: string }[];
  licenses: { id: string; source: string; status: string }[];
  subscriptions: string[];
};
export type DirectoryOrganization = {
  id: string;
  name: string;
  status: string;
  createdAt: string;
  createdBy: string | null;
  plan: number;
  paidPlan: number;
  offeredPlan: number;
  trialEndsAt: string | null;
  restaurants: DirectoryRestaurant[];
};
export type GrantableModule = { id: string; name: string; kind: "plan" | "monthly" | "license" };
export type JournalEntry = {
  created_at: string;
  action: string;
  target: string;
  organization_id: string | null;
  restaurant_id: string | null;
  actor_name: string | null;
};
export type { MigrationInventory };
export type AdminDirectory = {
  accounts: DirectoryAccount[];
  organizations: DirectoryOrganization[];
  modules: GrantableModule[];
  journal: JournalEntry[];
  migrations: MigrationInventory;
};

const planModules = new Set(["floor", "booking", "website", "online-orders"]);
const monthly = new Set<string>(monthlyAddonIds);

export async function adminDirectory(db: DB, user: Actor): Promise<AdminDirectory> {
  await assertSuperAdmin(db, user);
  const raw = (await one<{ v: Omit<AdminDirectory, "modules" | "migrations"> & { products: { id: string; name: string }[] } }>(
    db,
    "SELECT app.admin_directory() AS v",
  )).v;
  const versions = (await one<{ v: number[] }>(db, "SELECT app.admin_schema_versions() AS v")).v;
  const modules: GrantableModule[] = [
    ...addonCatalog.map((a) => ({
      id: a.id,
      name: a.name,
      kind: (planModules.has(a.id) ? "plan" : monthly.has(a.id) ? "monthly" : "license") as GrantableModule["kind"],
    })),
    ...raw.products
      .filter((p) => !addonCatalog.some((a) => a.id === p.id))
      .map((p) => ({ id: p.id, name: p.name, kind: "license" as const })),
  ];
  return {
    accounts: raw.accounts,
    organizations: raw.organizations,
    journal: raw.journal,
    modules,
    migrations: compareMigrations(versions),
  };
}

const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const id = z.string().min(1).max(200);
export const consoleActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("grantAddon"), restaurantId: id, addon: slug, granted: z.boolean() }),
  z.object({ type: z.literal("setPlan"), organizationId: id, plan: z.union([z.literal(0), z.literal(39)]) }),
  z.object({ type: z.literal("setOrganizationStatus"), organizationId: id, status: z.enum(["active", "suspended"]) }),
]);
export type ConsoleAction = z.infer<typeof consoleActionSchema>;

export async function performConsoleAction(db: DB, user: Actor, input: ConsoleAction) {
  await assertSuperAdmin(db, user);
  if (input.type === "grantAddon") {
    await db.query("SELECT app.admin_grant_addon($1,$2,$3)", [input.restaurantId, input.addon, input.granted]);
    return { ok: true, message: input.granted ? `Module « ${input.addon} » accordé.` : `Module « ${input.addon} » retiré.` };
  }
  if (input.type === "setOrganizationStatus") {
    await db.query("SELECT app.admin_set_organization_status($1,$2)", [input.organizationId, input.status]);
    return { ok: true, message: input.status === "suspended" ? "Accès de l'organisation suspendu." : "Accès de l'organisation rétabli." };
  }
  await db.query("SELECT app.admin_set_plan($1,$2)", [input.organizationId, input.plan]);
  return { ok: true, message: input.plan ? "Plan Studio offert." : "Plan offert retiré." };
}
