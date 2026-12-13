import { PostgresDatabase } from "../src/infrastructure/database/postgres";
import { compareMigrations } from "../src/infrastructure/database/migrate";

/* Liste fiable de ce qui est réellement appliqué sur une base : lecture seule.
   Usage : MIGRATION_DATABASE_URL=… npm run db:status   (ou --json) */
const url = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
if (!url) throw new Error("MIGRATION_DATABASE_URL (ou DATABASE_URL) requis.");
const db = new PostgresDatabase(url);
try {
  const result = await db.transaction(async (tx) => {
    await tx.query("SET TRANSACTION READ ONLY");
    const exists = await tx.query<{ exists: boolean }>(
      "SELECT to_regclass('public.schema_versions') IS NOT NULL AS exists",
    );
    if (!exists.rows[0].exists) return null;
    return (await tx.query<{ version: number }>("SELECT version FROM schema_versions ORDER BY version")).rows.map(
      (r) => Number(r.version),
    );
  });
  if (!result) {
    console.log("Aucune table schema_versions : base vierge.");
  } else {
    const inventory = compareMigrations(result);
    if (process.argv.includes("--json")) console.log(JSON.stringify(inventory, null, 2));
    else {
      console.log(`Appliquées : ${inventory.applied.length} (dernière : ${inventory.applied.at(-1) ?? "aucune"})`);
      console.log(`Manquantes : ${inventory.missing.length}`);
      for (const m of inventory.missing) console.log(`  - ${m.version}  ${m.file}`);
      if (inventory.unknown.length) console.log(`Inconnues de ce code : ${inventory.unknown.join(", ")}`);
    }
  }
} finally {
  await db.close();
}
