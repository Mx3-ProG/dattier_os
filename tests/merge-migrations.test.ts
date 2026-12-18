import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { expectedMigrations, migrate } from "../src/infrastructure/database/migrate";

for (const historical of ["crm", "offers"] as const) {
  test(`merge repairs the version 151 collision from the ${historical} branch without deleting profiles`, async () => {
    const db = new PGlite();
    try {
      await db.exec(await readFile("database/migrations/001_core.sql", "utf8"));
      await migrate(db);
      await db.exec("INSERT INTO profiles(id,name,role,email) VALUES('preserved','Preserved','OWNER','preserved@example.test')");
      // Reproduce either historical branch: version 151 recorded, one feature absent.
      await db.exec(historical === "crm"
        ? "DROP TABLE business_products,business_services CASCADE"
        : "DROP TABLE crm_checkout_followups CASCADE");
      await db.exec("DELETE FROM schema_versions WHERE version BETWEEN 185 AND 188");
      await migrate(db);
      await migrate(db);
      const { rows } = await db.query<{ crm: string; offers: string; profiles: number }>(
        "SELECT to_regclass('public.crm_checkout_followups')::text AS crm,to_regclass('public.business_services')::text AS offers,(SELECT count(*)::integer FROM profiles WHERE id='preserved') AS profiles",
      );
      assert.equal(rows[0].crm, "crm_checkout_followups");
      assert.equal(rows[0].offers, "business_services");
      assert.equal(rows[0].profiles, 1);
    } finally {
      await db.close();
    }
  });
}

test("historical billing database keeps a 30-day grant and records every migration", async () => {
  const db = new PGlite();
  try {
    const run = async (file: string) => db.exec(await readFile("database/migrations/" + file, "utf8"));
    for (const migration of expectedMigrations.filter(m => m.version <= 112)) await run(migration.file);
    await run("170_black_friday_trial.sql");
    await run("171_platform_billing.sql");
    await run("179_home_assistance_industry.sql");
    await db.exec(`
      INSERT INTO organizations(id,name) VALUES ('custom','Custom trial');
      ALTER TABLE app.organization_plans DROP CONSTRAINT organization_trial_dates;
      UPDATE app.organization_plans SET trial_started_at=now(),trial_ends_at=now()+interval '30 days'
        WHERE organization_id='custom';
    `);
    const deadline = async () => (await db.query<{trial_ends_at:string}>("SELECT trial_ends_at::text FROM app.organization_plans WHERE organization_id='custom'")).rows[0];
    const before = await deadline();
    assert.ok(before?.trial_ends_at);
    await migrate(db);
    await migrate(db);
    assert.deepEqual(await deadline(), before);
    const versions = (await db.query<{version:number}>("SELECT version FROM schema_versions")).rows.map(r => r.version);
    assert.deepEqual(expectedMigrations.filter(m => !versions.includes(m.version)), []);
  } finally {
    await db.close();
  }
});
