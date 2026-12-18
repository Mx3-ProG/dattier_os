import { manageAccount } from "../src/features/admin/account";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { migrate } from "../src/infrastructure/database/migrate";
import { platformPerform } from "../src/features/platform/service";
import type { DB } from "../src/infrastructure/database/db";
import { onboardingInput } from "./support/onboarding";

const ADMIN = "oidc:admin";
const CLIENT = "oidc:client";

test("console super admin : annuaire, plan et modules offerts, garde-fous", async () => {
  const db = new PGlite();
  try {
    await db.exec(await readFile("database/migrations/001_core.sql", "utf8"));
    await migrate(db);
    await db.exec(
      "CREATE ROLE console_app NOLOGIN; GRANT USAGE ON SCHEMA public,app TO console_app; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO console_app; GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO console_app; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO console_app;",
    );
    const as = <T>(who: string, fn: (tx: DB) => Promise<T>, restaurant?: string) =>
      db.transaction(async (tx) => {
        await tx.exec("SET LOCAL ROLE console_app");
        await tx.query("SELECT set_config('app.user_id',$1,true)", [who]);
        if (restaurant) await tx.query("SELECT set_config('app.restaurant_id',$1,true)", [restaurant]);
        return fn(tx);
      });
    const value = async <T>(who: string, sql: string, params: unknown[] = [], restaurant?: string) =>
      as(who, async (tx) => (await tx.query<{ v: T }>(sql, params)).rows[0].v, restaurant);

    // Connexion : seul ensure_profile (SECURITY DEFINER) peut inscrire le super admin.
    await as(ADMIN, (tx) => tx.query("SELECT app.ensure_profile($1,'Mat','MAT75.DEFF@gmail.com ')", [ADMIN]));
    await as(CLIENT, (tx) => tx.query("SELECT app.ensure_profile($1,'Client','client@example.test')", [CLIENT]));
    assert.equal(await value<boolean>(ADMIN, "SELECT app.is_platform_admin($1) AS v", [ADMIN]), true);

    // Un client qui se donne le rôle SUPER_ADMIN dans son profil ne devient pas admin.
    await as(CLIENT, (tx) => tx.query("UPDATE profiles SET role='SUPER_ADMIN' WHERE id=$1", [CLIENT]));
    assert.equal(await value<boolean>(CLIENT, "SELECT app.is_platform_admin($1) AS v", [CLIENT]), false);
    await assert.rejects(as(CLIENT, (tx) => tx.query("SELECT app.admin_directory()")), /Super Admin requis/);

    const client = "oidc:empty";
    await as(client, tx => tx.query("SELECT app.ensure_profile($1,'Empty','empty@example.test')", [client]));
    const create = { type: "provision" as const, profileId: client, name: "Atelier",
      organization: {kind: "new" as const, name: "Groupe"}, activity: onboardingInput().activity };
    await assert.rejects(as(CLIENT, tx => manageAccount(tx, create)));
    await as(ADMIN, async tx => {
      await manageAccount(tx, create);
      assert.equal((await tx.query<{id:string}>("SELECT app.user_id() id")).rows[0].id, ADMIN);
    });
    const orgId = await value<string>(client, "SELECT organization_id AS v FROM organization_memberships WHERE profile_id=$1 AND role='OWNER'", [client]);
    assert.ok(orgId);
    await as(ADMIN, tx => manageAccount(tx,{type:"rename",profileId:client,organizationId:orgId,name:"Atelier Nord"}));
    await assert.rejects(as(ADMIN, tx => manageAccount(tx,{type:"rename",profileId:CLIENT,organizationId:orgId,name:"Erreur"})));
    assert.equal(await value<string>(client,"SELECT name AS v FROM organizations WHERE id=$1",[orgId]),"Atelier Nord");
    const digest = "a".repeat(64);
    const session = (op:string) => value<boolean>(client,"SELECT app.identity_session($1,$2,now()+interval '1 hour') AS v",[op,digest]);
    assert.equal(await session("open"),true);
    await assert.rejects(as(client,tx=>tx.query("SELECT app.admin_session_dates()")));
    assert.equal((await value<Record<string,string[]>>(ADMIN,"SELECT app.admin_session_dates() AS v"))[client].length,1);
    await as(ADMIN,tx=>tx.query("SELECT app.admin_disconnect($1)",[client]));
    assert.equal(await session("check"),false);

    const created = (await as(CLIENT, (tx) =>
      platformPerform(tx, { id: CLIENT, name: "Client", role: "OWNER" }, {
        action: "onboard", organization: "Chez le client", restaurant: "Boutique", ...onboardingInput(),
      }),
    )) as { organization: string; restaurant: string };
    // Fin d'essai : plus de plan.
    await db.query(
      "UPDATE app.organization_plans SET trial_started_at=now()-interval '9 days',trial_ends_at=now()-interval '2 days' WHERE organization_id=$1",
      [created.organization],
    );
    assert.equal(await value<number>(CLIENT, "SELECT coalesce(app.restaurant_plan($1),0) AS v", [created.restaurant]), 0);

    // Le super admin voit toutes les organisations et l'établissement du client.
    const directory = await value<{ organizations: { id: string; restaurants: { id: string }[] }[]; accounts: { id: string }[] }>(
      ADMIN, "SELECT app.admin_directory() AS v",
    );
    const org = directory.organizations.find((o) => o.id === created.organization);
    assert.ok(org, "organisation du client visible");
    assert.deepEqual(org.restaurants.map((r) => r.id), [created.restaurant]);
    assert.equal(directory.accounts.length, 3);
    // Il peut lire l'établissement du client (RLS) sans en être membre.
    assert.equal(await value<number>(ADMIN, "SELECT count(*)::int AS v FROM restaurants WHERE id=$1", [created.restaurant]), 1);

    // Module mensuel payant accordé sans paiement : le plan Studio est offert avec.
    assert.equal(await value<string>(ADMIN, "SELECT app.admin_grant_addon($1,'payroll',true) AS v", [created.restaurant]), "monthly");
    assert.equal(await value<number>(CLIENT, "SELECT coalesce(app.restaurant_plan($1),0) AS v", [created.restaurant]), 39);
    assert.equal(
      await value<boolean>(CLIENT, "SELECT app.module_available($1,'payroll') AS v", [created.restaurant], created.restaurant),
      true,
    );
    // Licence de boutique accordée.
    const product = (await db.query<{ id: string }>("SELECT id FROM addon_products ORDER BY id LIMIT 1")).rows[0].id;
    assert.equal(await value<string>(ADMIN, "SELECT app.admin_grant_addon($1,$2,true) AS v", [created.restaurant, product]), "license");
    assert.equal(await value<boolean>(CLIENT, "SELECT app.addon_installed($1,$2) AS v", [created.restaurant, product], created.restaurant), true);

    // Retrait : le module disparaît, le journal garde la trace.
    await as(ADMIN, (tx) => tx.query("SELECT app.admin_grant_addon($1,'payroll',false)", [created.restaurant]));
    assert.equal(
      await value<boolean>(CLIENT, "SELECT app.module_available($1,'payroll') AS v", [created.restaurant], created.restaurant),
      false,
    );
    const journal = await value<{ action: string; target: string }[]>(ADMIN, "SELECT app.admin_directory()->'journal' AS v");
    assert.deepEqual(
      journal.map((j) => `${j.action}:${j.target}`).sort(),
      ["addon_granted:payroll", `addon_granted:${product}`, "addon_withdrawn:payroll", "plan_offered:39",
        "disconnect:oidc:empty", "provision:oidc:empty · Atelier", "rename:oidc:empty · Atelier Nord"].sort(),
    );

    const addSite = () => as(ADMIN, tx => manageAccount(tx, {...create, name:"Atelier Sud", organization:{kind:"existing",id:orgId}}));
    await assert.rejects(addSite(), /Quota/);
    await db.query("UPDATE app.organization_plans SET seats=2 WHERE organization_id=$1",[orgId]);
    await addSite();
    assert.equal(await value<number>(client, "SELECT count(*)::int AS v FROM memberships WHERE profile_id=$1 AND role='OWNER'",[client]), 2);
    assert.equal((await db.query("SELECT * FROM memberships WHERE profile_id=$1",[ADMIN])).rows.length,0);
    assert.equal(await session("open"),true);
    await session("close");
    assert.equal(await session("check"),false);
    // Un client ne peut ni s'offrir un module ni lire le journal.
    await assert.rejects(as(CLIENT, (tx) => tx.query("SELECT app.admin_grant_addon($1,'payroll',true)", [created.restaurant])), /Super Admin requis/);
    await assert.rejects(as(CLIENT, (tx) => tx.query("SELECT app.admin_set_plan($1,39)", [created.organization])), /Super Admin requis/);
    assert.equal(await value<number>(CLIENT, "SELECT count(*)::int AS v FROM admin_grant_journal"), 0);

    // Plan retiré, suspension d'un compte, super admin protégé.
    await as(ADMIN, (tx) => tx.query("SELECT app.admin_set_plan($1,0)", [created.organization]));
    assert.equal(await value<number>(CLIENT, "SELECT coalesce(app.restaurant_plan($1),0) AS v", [created.restaurant]), 0);
    const days = (n: number, who = ADMIN) => value(who, "SELECT app.admin_access_days($1,$2) AS v", [created.organization,n]);
    const reminder = () => value(CLIENT, "SELECT app.claim_billing_reminder() AS v");
    const access = () => value(CLIENT, "SELECT app.has_restaurant($1) AS v", [created.restaurant]);
    await assert.rejects(days(15, CLIENT), /Super Admin requis/);
    await assert.rejects(days(-1), /invalide/);
    await days(15);
    assert.equal(await access(), true);
    assert.equal(await reminder(), null);
    assert.equal(await value(CLIENT, "SELECT trial_ends_at BETWEEN now()+interval '14 days 23 hours' AND now()+interval '15 days' AS v FROM app.organization_trial($1)", [created.organization]), true);
    for (const open of [false,true]) {
      await value(ADMIN, "SELECT app.admin_site_access($1,$2) AS v", [created.restaurant,open]);
      assert.equal(await access(), open);
    }
    await db.query("UPDATE app.organization_plans SET trial_started_at=now()-interval '16 days',trial_ends_at=now()-interval '1 day' WHERE organization_id=$1",[created.organization]);
    assert.equal(await access(), false);
    assert.equal(await reminder(), created.organization);
    assert.equal(await reminder(), null);
    await days(0);
    assert.equal(await reminder(), created.organization);
    await days(0);
    await value(ADMIN,"SELECT app.admin_set_plan($1,39) AS v",[created.organization]);
    assert.equal(await reminder(), null);
    assert.equal(await access(), true);
    await db.query("INSERT INTO sessions VALUES('fake',$1,now()+interval '1 hour')",[CLIENT]);
    await value(ADMIN,"SELECT app.admin_disconnect($1) AS v",[CLIENT]);
    assert.equal((await db.query("SELECT * FROM sessions")).rows.length,0);
    await as(ADMIN, (tx) => tx.query("SELECT app.admin_set_profile_status($1,'suspended')", [CLIENT]));
    assert.equal((await db.query<{ status: string }>("SELECT status FROM profiles WHERE id=$1", [CLIENT])).rows[0].status, "suspended");
    await assert.rejects(as(ADMIN, (tx) => tx.query("SELECT app.admin_set_profile_status($1,'suspended')", [ADMIN])), /protégé/);
    assert.ok((await value<number[]>(ADMIN, "SELECT app.admin_schema_versions() AS v")).includes(210));
  } finally {
    await db.close();
  }
});
