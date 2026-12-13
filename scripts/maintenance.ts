/* Mode maintenance depuis un terminal (connexion propriétaire, comme les migrations).
   Usage : MIGRATION_DATABASE_URL=… npm run maintenance -- etat
           MIGRATION_DATABASE_URL=… npm run maintenance -- fermer ["message"]
           MIGRATION_DATABASE_URL=… npm run maintenance -- lecture-seule ["message"]
           MIGRATION_DATABASE_URL=… npm run maintenance -- ouvrir
   Les instances appliquent le changement sous 5 secondes. Chaque changement est journalisé. */
import { PostgresDatabase } from "../src/infrastructure/database/postgres";
import { readMaintenance } from "../src/infrastructure/maintenance/state";
import type { MaintenanceMode } from "../src/infrastructure/maintenance/policy";

const COMMANDS: Record<string, MaintenanceMode | "status"> = {
  etat: "status",
  fermer: "closed",
  "lecture-seule": "read_only",
  ouvrir: "open",
};
const LABELS: Record<MaintenanceMode, string> = { open: "ouvert", read_only: "lecture seule", closed: "fermé" };

const [command, message] = process.argv.slice(2);
const target = COMMANDS[command ?? ""];
if (!target) {
  console.error("Usage : npm run maintenance -- etat | fermer [message] | lecture-seule [message] | ouvrir");
  process.exit(1);
}
const url = process.env.MIGRATION_DATABASE_URL;
if (!url) throw new Error("MIGRATION_DATABASE_URL requis (rôle propriétaire).");

const db = new PostgresDatabase(url);
try {
  if (target !== "status")
    await db.transaction(async (tx) => {
      await tx.query(
        "UPDATE app.platform_maintenance SET mode=$1, message=nullif(btrim($2),''), updated_at=now(), updated_by='terminal' WHERE id",
        [target, message ?? null],
      );
      await tx.query(
        "INSERT INTO app.platform_maintenance_journal(actor, mode, message) VALUES ('terminal', $1, nullif(btrim($2),''))",
        [target, message ?? null],
      );
    });
  const state = await readMaintenance(db);
  console.log(`Mode maintenance : ${LABELS[state.mode]}${state.message ? ` · « ${state.message} »` : ""}`);
  if (state.updatedAt) console.log(`Modifié le ${new Date(state.updatedAt).toLocaleString("fr-FR")} par ${state.updatedBy ?? "?"}`);
} finally {
  await db.close();
}
