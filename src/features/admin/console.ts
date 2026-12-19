import { accountActions, manageAccount } from "./account";
import { sendEmail } from "@/features/messaging/service";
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
  sessions: number;
  sessionDates?: string[];
  platformAdmin: boolean;
  organizations: { id: string; role: string }[];
  restaurants: { id: string; role: string }[];
};
export type DirectoryRestaurant = {
  id: string;
  name: string;
  industry: string | null;
  trade: string | null;
  closed: boolean;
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
  const available = (await one<{v:boolean}>(db, `SELECT
    has_function_privilege(current_user,to_regprocedure('app.identity_session(text,text,timestamptz)'),'EXECUTE')
    AND has_function_privilege(current_user,to_regprocedure('app.admin_session_dates()'),'EXECUTE') AS v`)).v;
  const dates = available ? (await one<{ v: Record<string,string[]> }>(db, "SELECT app.admin_session_dates() AS v")).v : null;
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
    accounts: raw.accounts.map(a => ({ ...a, sessions: dates?.[a.id]?.length ?? 0, sessionDates: dates ? dates[a.id] ?? [] : undefined })),
    organizations: raw.organizations,
    journal: raw.journal,
    modules,
    migrations: compareMigrations(versions),
  };
}

const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const id = z.string().min(1).max(200);
export const consoleActionSchema = z.discriminatedUnion("type", [
  ...accountActions,
  z.object({ type: z.literal("accountStatus"), profileId: id, status: z.enum(["active","suspended"]) }),
  z.object({ type: z.literal("invite"), email: z.string().trim().email().max(254) }),
  z.object({ type: z.literal("disconnect"), profileId: id }),
  z.object({ type: z.literal("siteAccess"), restaurantId: id, open: z.boolean() }),
  z.object({ type: z.literal("accessDays"), organizationId: id, days: z.number().int().min(0).max(36500) }),
  z.object({ type: z.literal("grantAddon"), restaurantId: id, addon: slug, granted: z.boolean() }),
  z.object({ type: z.literal("setPlan"), organizationId: id, plan: z.union([z.literal(0), z.literal(39)]) }),
  z.object({ type: z.literal("setOrganizationStatus"), organizationId: id, status: z.enum(["active", "suspended"]) }),
]);
export type ConsoleAction = z.infer<typeof consoleActionSchema>;

export async function performConsoleAction(db: DB, user: Actor, input: ConsoleAction) {
  await assertSuperAdmin(db, user);
  if (input.type === "rename" || input.type === "provision") return manageAccount(db, input);
  if (input.type === "accountStatus") {
    await db.query("SELECT app.admin_set_profile_status($1,$2)", [input.profileId,input.status]);
    return { ok: true, message: "Statut du compte modifié." };
  }
  if (input.type === "invite") {
    await db.query("SELECT app.require_platform_admin()");
    if (!process.env.EMAIL_FROM || !process.env.RESEND_API_KEY) throw new Error("Envoi d’e-mails non configuré.");
    await sendEmail(input.email, "Invitation à Studio OS",
      "Bonjour,\n\nVous êtes invité à vous connecter à Studio OS. Ouvrez https://www.studio-os.digital/connexion et demandez votre code avec cette adresse e-mail. Gardez ce code confidentiel.",
      process.env.EMAIL_FROM);
    return { ok: true, message: "Invitation transmise au service d’envoi." };
  }
  if (input.type === "disconnect") {
    await db.query("SELECT app.admin_disconnect($1)", [input.profileId]);
    return { ok: true, message: "Sessions révoquées." };
  }
  if (input.type === "siteAccess") {
    await db.query("SELECT app.admin_site_access($1,$2)", [input.restaurantId, input.open]);
    return { ok: true, message: input.open ? "Verrou retiré." : "Établissement verrouillé." };
  }
  if (input.type === "accessDays") {
    await db.query("SELECT app.admin_access_days($1,$2)", [input.organizationId, input.days]);
    return { ok: true, message: input.days ? "Échéance mise à jour." : "Paiement demandé dans l’espace propriétaire." };
  }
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
