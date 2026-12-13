import { getDb, type DB } from "../database/db";
import { environmentOverride, isMaintenanceMode, OPEN, type MaintenanceMode, type MaintenanceState } from "./policy";

type Row = {
  mode: string;
  message: string | null;
  announcement: string | null;
  planned_at: string | Date | null;
  updated_at: string | Date | null;
  updated_by: string | null;
};
const iso = (value: string | Date | null) => (value ? new Date(value).toISOString() : null);

/** État enregistré en base (sans la surcharge MAINTENANCE_MODE). */
export async function readMaintenance(db: DB): Promise<MaintenanceState> {
  const { rows } = await db.query<Row>("SELECT * FROM app.maintenance_state()");
  const row = rows[0];
  if (!row || !isMaintenanceMode(row.mode)) return OPEN;
  return {
    mode: row.mode,
    message: row.message,
    announcement: row.announcement,
    plannedAt: iso(row.planned_at),
    updatedAt: iso(row.updated_at),
    updatedBy: row.updated_by,
    source: "database",
  };
}

export type MaintenanceInput = {
  mode: MaintenanceMode;
  message?: string | null;
  announcement?: string | null;
  plannedAt?: string | null;
};

/** Réservé au Super Admin : la fonction SQL le vérifie et journalise le changement. */
export async function writeMaintenance(db: DB, input: MaintenanceInput) {
  if (!isMaintenanceMode(input.mode)) throw new Error("Mode de maintenance inconnu.");
  const planned = input.plannedAt ? new Date(input.plannedAt) : null;
  if (planned && Number.isNaN(planned.getTime())) throw new Error("Date de maintenance invalide.");
  await db.query("SELECT app.set_maintenance($1,$2,$3,$4)", [
    input.mode,
    input.message?.slice(0, 500) ?? null,
    input.announcement?.slice(0, 300) ?? null,
    planned?.toISOString() ?? null,
  ]);
  clearMaintenanceCache();
}

/* Le proxy lit l'état à chaque requête : cache court par instance.
   Base injoignable : on garde le dernier état connu (sinon ouvert ; MAINTENANCE_MODE sert de secours). */
const TTL_MS = 5_000;
const cache = globalThis as unknown as { studioMaintenance?: { state: MaintenanceState; at: number } };

export function clearMaintenanceCache() {
  cache.studioMaintenance = undefined;
}

export async function currentMaintenance(): Promise<MaintenanceState> {
  const forced = environmentOverride();
  if (forced) return forced;
  const cached = cache.studioMaintenance;
  if (cached && Date.now() - cached.at < TTL_MS) return cached.state;
  try {
    const state = await readMaintenance(await getDb());
    cache.studioMaintenance = { state, at: Date.now() };
    return state;
  } catch {
    // Évite de marteler une base en panne : on réessaie après le délai du cache.
    const state = cached?.state ?? OPEN;
    cache.studioMaintenance = { state, at: Date.now() };
    return state;
  }
}
