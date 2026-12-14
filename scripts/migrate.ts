import { readFile } from "node:fs/promises";
import { PostgresDatabase } from "../src/infrastructure/database/postgres";
import { applyMigrations } from "../src/infrastructure/database/migrate";
import type { DB } from "../src/infrastructure/database/types";

/* Usage : MIGRATION_DATABASE_URL=… npm run db:migrate            applique les migrations manquantes
           MIGRATION_DATABASE_URL=… npm run db:migrate -- --essai  les applique puis annule tout (rien n'est enregistré) */
const url = process.env.MIGRATION_DATABASE_URL;
if (!url)
  throw new Error(
    "MIGRATION_DATABASE_URL requis ; ne pas utiliser le rôle applicatif pour migrer.",
  );
const dryRun = process.argv.includes("--essai");
const ROLLBACK = Symbol("essai");
const db = new PostgresDatabase(url);
const versions = async (tx: DB) =>
  (await tx.query<{ version: number }>("SELECT version FROM schema_versions ORDER BY version")).rows.map((r) => Number(r.version));
try {
  await db.transaction(async (tx) => {
    // Les migrations longues dépassent le délai par défaut de la transaction.
    await tx.query("SET LOCAL statement_timeout = '5min'");
    await tx.query("SELECT pg_advisory_xact_lock(742938201)");
    const exists = await tx.query<{ exists: boolean }>(
      "SELECT to_regclass('public.schema_versions') IS NOT NULL AS exists",
    );
    if (!exists.rows[0].exists)
      await tx.exec(await readFile("database/migrations/001_core.sql", "utf8"));
    const before = new Set(await versions(tx));
    // Essai : photographie des dates d'essai, pour mesurer ce que les migrations changent chez les clients.
    const plans = dryRun && (await tx.query<{ t: string | null }>("SELECT to_regclass('app.organization_plans')::text AS t")).rows[0].t;
    if (plans)
      await tx.exec("CREATE TEMP TABLE essai_plans ON COMMIT DROP AS SELECT organization_id, trial_ends_at FROM app.organization_plans");
    const started = Date.now();
    await applyMigrations(tx);
    const added = (await versions(tx)).filter((v) => !before.has(v));
    console.log(
      added.length
        ? `${dryRun ? "Appliqueraient" : "Appliquées"} : ${added.join(", ")} (${((Date.now() - started) / 1000).toFixed(1)} s)`
        : "Aucune migration manquante.",
    );
    if (plans) {
      const { rows } = await tx.query<{ n: number; total: number }>(
        `SELECT count(*) FILTER (WHERE p.trial_ends_at IS DISTINCT FROM e.trial_ends_at)::int AS n, count(*)::int AS total
         FROM essai_plans e JOIN app.organization_plans p USING (organization_id)`,
      );
      console.log(`Dates de fin d'essai modifiées : ${rows[0].n} organisation(s) sur ${rows[0].total}.`);
    }
    if (dryRun) throw ROLLBACK;
  });
  console.log("Migrations appliquées sans données de démonstration.");
} catch (error) {
  if (error !== ROLLBACK) throw error;
  console.log("Essai réussi : tout a été annulé, la base n'a pas changé.");
} finally {
  await db.close();
}
