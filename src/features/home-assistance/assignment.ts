import {
  addMinutes,
  eachLocalDate,
  isoWeekStart,
  localDateString,
  overlaps,
  timeToMinutes,
  weekdayOf,
  zonedToUtc,
  minutesToTime,
} from "./time";

/**
 * Scheduling engine — pure functions. The database exclusion constraint on
 * booking_assignments remains the final guarantee against double booking; this
 * module computes what is *offered* and explains *why* a worker is proposed.
 */

export type Interval = { start: Date; end: Date };

export type WorkerCandidate = {
  id: string;
  fullName: string;
  skills: string[];
  serviceAreaIds: string[];
  languages: string[];
  maxWeeklyMinutes: number;
  /** weekday 0 = Monday, local "HH:MM" */
  availability: {
    weekday: number;
    start: string;
    end: string;
    validFrom?: string | null;
    validTo?: string | null;
  }[];
  absences: Interval[];
  /** Existing active assignments; `end` already includes the travel buffer (DB period). */
  busy: Interval[];
  /** Booked minutes per ISO week start (YYYY-MM-DD) */
  bookedMinutesByWeek: Record<string, number>;
  /** Beneficiary ids this worker has served before (continuity). */
  servedBeneficiaryIds: string[];
  location?: { lat: number; lng: number } | null;
};

export type SlotRequest = {
  requiredSkill: string | null;
  serviceAreaId: string;
  durationMinutes: number;
  dateFrom: string; // local YYYY-MM-DD
  dateTo: string; // local YYYY-MM-DD
  beneficiaryId?: string | null;
  preferredWorkerId?: string | null;
  preferredLanguage?: string | null;
  location?: { lat: number; lng: number } | null;
};

export type SchedulingConstraints = {
  timeZone: string;
  now: Date;
  stepMinutes: number; // granularity of offered start times
  travelBufferMinutes: number;
  minNoticeHours: number;
  workers: WorkerCandidate[];
  /** Optional business hours clamp, local "HH:MM" */
  dayStart?: string;
  dayEnd?: string;
};

export type AvailableSlot = {
  start: Date;
  end: Date;
  localDate: string;
  localTime: string;
  /** Eligible workers, best first (see assignBestWorker) */
  workers: RankedWorker[];
};

export type ScoreReason = {
  criterion: "continuity" | "preference" | "workload" | "language" | "distance";
  points: number;
  detail: string;
};
export type RankedWorker = {
  workerId: string;
  fullName: string;
  score: number;
  reasons: ScoreReason[];
};

export function isEligible(
  worker: WorkerCandidate,
  req: Pick<SlotRequest, "requiredSkill" | "serviceAreaId">,
): boolean {
  if (req.requiredSkill && !worker.skills.includes(req.requiredSkill))
    return false;
  if (!worker.serviceAreaIds.includes(req.serviceAreaId)) return false;
  return true;
}

/** Can `worker` take [start, start+duration) — availability, absences, conflicts, weekly cap. */
export function canWorkerTake(
  worker: WorkerCandidate,
  start: Date,
  durationMinutes: number,
  c: Pick<SchedulingConstraints, "timeZone" | "travelBufferMinutes">,
): boolean {
  const end = addMinutes(start, durationMinutes);
  const localDate = localDateString(start, c.timeZone);
  const wd = weekdayOf(localDate);
  const fitsWindow = worker.availability.some((a) => {
    if (a.weekday !== wd) return false;
    if (a.validFrom && localDate < a.validFrom) return false;
    if (a.validTo && localDate > a.validTo) return false;
    const ws = zonedToUtc(localDate, a.start, c.timeZone);
    const we = zonedToUtc(localDate, a.end, c.timeZone);
    return start >= ws && end <= we;
  });
  if (!fitsWindow) return false;
  if (worker.absences.some((a) => overlaps(start, end, a.start, a.end)))
    return false;
  const occupied = addMinutes(end, c.travelBufferMinutes);
  if (worker.busy.some((b) => overlaps(start, occupied, b.start, b.end)))
    return false;
  const week = isoWeekStart(localDate);
  if (
    (worker.bookedMinutesByWeek[week] ?? 0) + durationMinutes >
    worker.maxWeeklyMinutes
  )
    return false;
  return true;
}

function haversineKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
) {
  const R = 6371,
    toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat),
    dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Rank eligible & available workers with an explainable score.
 * Criteria never include age, health or any protected characteristic of the beneficiary.
 */
export function assignBestWorker(
  booking: {
    start: Date;
    durationMinutes: number;
    beneficiaryId?: string | null;
    preferredWorkerId?: string | null;
    preferredLanguage?: string | null;
    location?: { lat: number; lng: number } | null;
  },
  availableWorkers: WorkerCandidate[],
  timeZone: string,
): RankedWorker[] {
  const week = isoWeekStart(localDateString(booking.start, timeZone));
  return availableWorkers
    .map((w) => {
      const reasons: ScoreReason[] = [];
      if (
        booking.beneficiaryId &&
        w.servedBeneficiaryIds.includes(booking.beneficiaryId)
      )
        reasons.push({
          criterion: "continuity",
          points: 40,
          detail: "already served this beneficiary",
        });
      if (booking.preferredWorkerId === w.id)
        reasons.push({
          criterion: "preference",
          points: 30,
          detail: "preferred by the customer",
        });
      const load =
        (w.bookedMinutesByWeek[week] ?? 0) / Math.max(1, w.maxWeeklyMinutes);
      reasons.push({
        criterion: "workload",
        points: Math.round(20 * (1 - Math.min(1, load))),
        detail: `${Math.round(load * 100)}% of weekly capacity used`,
      });
      if (
        booking.preferredLanguage &&
        w.languages.includes(booking.preferredLanguage)
      )
        reasons.push({
          criterion: "language",
          points: 10,
          detail: `speaks ${booking.preferredLanguage}`,
        });
      if (booking.location && w.location) {
        const km = haversineKm(booking.location, w.location);
        reasons.push({
          criterion: "distance",
          points: -Math.min(20, Math.round(km)),
          detail: `${km.toFixed(1)} km away`,
        });
      }
      return {
        workerId: w.id,
        fullName: w.fullName,
        score: reasons.reduce((s, r) => s + r.points, 0),
        reasons,
      };
    })
    .sort((a, b) => b.score - a.score || a.workerId.localeCompare(b.workerId));
}

/**
 * Compute bookable slots:
 * 1. eligible workers (skills, area) → 2-6. availability windows, absences, conflicts
 * incl. travel buffer, weekly cap, minimum notice → 7. collect slots → 8. rank workers.
 */
export function findAvailableSlots(
  request: SlotRequest,
  constraints: SchedulingConstraints,
): AvailableSlot[] {
  const { timeZone, stepMinutes } = constraints;
  if (request.durationMinutes <= 0 || stepMinutes <= 0) return [];
  const eligible = constraints.workers.filter((w) => isEligible(w, request));
  if (eligible.length === 0) return [];

  const earliest = addMinutes(constraints.now, constraints.minNoticeHours * 60);
  const slots: AvailableSlot[] = [];

  for (const localDate of eachLocalDate(request.dateFrom, request.dateTo)) {
    const wd = weekdayOf(localDate);
    // Candidate start minutes = union of windows of eligible workers on that weekday.
    const starts = new Set<number>();
    for (const w of eligible)
      for (const a of w.availability) {
        if (a.weekday !== wd) continue;
        let from = timeToMinutes(a.start),
          to = timeToMinutes(a.end);
        if (constraints.dayStart)
          from = Math.max(from, timeToMinutes(constraints.dayStart));
        if (constraints.dayEnd)
          to = Math.min(to, timeToMinutes(constraints.dayEnd));
        const aligned = Math.ceil(from / stepMinutes) * stepMinutes;
        for (
          let m = aligned;
          m + request.durationMinutes <= to;
          m += stepMinutes
        )
          starts.add(m);
      }
    for (const m of [...starts].sort((a, b) => a - b)) {
      const localTime = minutesToTime(m);
      const start = zonedToUtc(localDate, localTime, timeZone);
      if (start < earliest) continue;
      const free = eligible.filter((w) =>
        canWorkerTake(w, start, request.durationMinutes, constraints),
      );
      if (free.length === 0) continue;
      slots.push({
        start,
        end: addMinutes(start, request.durationMinutes),
        localDate,
        localTime,
        workers: assignBestWorker(
          {
            start,
            durationMinutes: request.durationMinutes,
            beneficiaryId: request.beneficiaryId,
            preferredWorkerId: request.preferredWorkerId,
            preferredLanguage: request.preferredLanguage,
            location: request.location,
          },
          free,
          timeZone,
        ),
      });
    }
  }
  return slots;
}

/** Expand a weekly recurrence into local occurrence dates. */
export function expandRecurrence(
  rule: {
    weekdays: number[];
    intervalWeeks: number;
    startsOn: string;
    endsOn?: string | null;
  },
  from: string,
  to: string,
): string[] {
  const out: string[] = [];
  const anchor = isoWeekStart(rule.startsOn);
  for (const d of eachLocalDate(from, to)) {
    if (d < rule.startsOn || (rule.endsOn && d > rule.endsOn)) continue;
    if (!rule.weekdays.includes(weekdayOf(d))) continue;
    const weeks = Math.round(
      (Date.parse(isoWeekStart(d)) - Date.parse(anchor)) / (7 * 86400000),
    );
    if (weeks % rule.intervalWeeks === 0) out.push(d);
  }
  return out;
}
