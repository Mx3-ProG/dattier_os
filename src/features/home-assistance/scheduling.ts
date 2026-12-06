import { one, type DB } from "@/infrastructure/database/db";

/** Contrôle métier partagé par la recherche, la création, l’affectation et le report. */
export async function requireWorkerAvailable(
  db: DB,
  restaurant: string,
  workerId: string,
  startsAt: string,
  endsAt: string,
  serviceId?: string,
  ignoreVisit = "",
) {
  if (serviceId) {
    const { eligible } = await one<{ eligible: boolean }>(
      db,
      "SELECT app.home_worker_eligible($1,$2,$3,$4,$5,$6) AS eligible",
      [restaurant, workerId, serviceId, startsAt, endsAt, ignoreVisit],
    );
    if (!eligible)
      throw new Error(
        "Intervenant indisponible ou non qualifié sur ce créneau.",
      );
    return;
  }
  const result = await one<{
    active: boolean;
    open: boolean;
    blocked: boolean;
    qualified: boolean;
  }>(
    db,
    `SELECT (w.active AND EXISTS(SELECT 1 FROM profiles p JOIN memberships m ON m.profile_id=p.id
      WHERE p.id=w.profile_id AND p.status='active' AND m.restaurant_id=w.restaurant_id)) AS active,
    EXISTS(SELECT 1 FROM home_worker_availability a WHERE a.restaurant_id=w.restaurant_id AND a.worker_id=w.id
      AND a.available AND a.starts_at<=$3::timestamptz AND a.ends_at>=$4::timestamptz) AS open,
    EXISTS(SELECT 1 FROM home_worker_availability a WHERE a.restaurant_id=w.restaurant_id AND a.worker_id=w.id
      AND NOT a.available AND a.starts_at<$4::timestamptz AND $3::timestamptz<a.ends_at) AS blocked,
    ($5::text IS NULL OR EXISTS(SELECT 1 FROM home_services s WHERE s.id=$5 AND s.restaurant_id=w.restaurant_id AND w.skills @> s.required_skills)) AS qualified
    FROM home_workers w WHERE w.id=$2 AND w.restaurant_id=$1`,
    [restaurant, workerId, startsAt, endsAt, serviceId ?? null],
  );
  if (!result.active || !result.open || result.blocked || !result.qualified)
    throw new Error("Intervenant indisponible ou non qualifié sur ce créneau.");
}
