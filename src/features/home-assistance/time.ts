/**
 * Timezone-aware helpers without external dependencies (Intl only).
 * Business rules (availability, surcharges) are expressed in the agency's local time.
 */

export type ZonedParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  /** ISO weekday index, 0 = Monday … 6 = Sunday */
  weekday: number;
};

const dtfCache = new Map<string, Intl.DateTimeFormat>();
function dtf(timeZone: string) {
  let f = dtfCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      weekday: "short",
    });
    dtfCache.set(timeZone, f);
  }
  return f;
}

const WEEKDAYS: Record<string, number> = {
  Mon: 0,
  Tue: 1,
  Wed: 2,
  Thu: 3,
  Fri: 4,
  Sat: 5,
  Sun: 6,
};

export function toZonedParts(date: Date, timeZone: string): ZonedParts {
  const parts = Object.fromEntries(
    dtf(timeZone)
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    weekday: WEEKDAYS[parts.weekday as string] ?? 0,
  };
}

function offsetMinutes(date: Date, timeZone: string): number {
  const p = toZonedParts(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  return Math.round(
    (asUtc - Math.floor(date.getTime() / 60000) * 60000) / 60000,
  );
}

/**
 * Convert a wall-clock local date+time in `timeZone` into a UTC Date.
 * For non-existent times (DST spring-forward gap) the result is shifted forward;
 * for ambiguous times (fall-back) the earlier instant is returned.
 */
export function zonedToUtc(
  localDate: string,
  localTime: string,
  timeZone: string,
): Date {
  const [y, m, d] = localDate.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  const [hh, mm] = localTime.split(":").map(Number) as [number, number];
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const off1 = offsetMinutes(new Date(guess), timeZone);
  let result = guess - off1 * 60000;
  const off2 = offsetMinutes(new Date(result), timeZone);
  if (off2 !== off1) {
    const alt = guess - off2 * 60000;
    // Prefer the candidate whose local rendering matches the requested wall time.
    const p = toZonedParts(new Date(alt), timeZone);
    result =
      p.hour === hh && p.minute === mm
        ? Math.min(alt, result)
        : Math.max(alt, result);
  }
  return new Date(result);
}

export function localDateString(date: Date, timeZone: string): string {
  const p = toZonedParts(date, timeZone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** Iterate local calendar dates between two YYYY-MM-DD strings (inclusive). */
export function* eachLocalDate(from: string, to: string): Generator<string> {
  const [fy, fm, fd] = from.split("-").map(Number) as [number, number, number];
  const end = to;
  const cursor = new Date(Date.UTC(fy, fm - 1, fd));
  for (let i = 0; i < 400; i++) {
    const s = cursor.toISOString().slice(0, 10);
    if (s > end) return;
    yield s;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
}

/** ISO weekday (0 = Monday) of a YYYY-MM-DD calendar date. */
export function weekdayOf(localDate: string): number {
  const [y, m, d] = localDate.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

/** Monday (YYYY-MM-DD) of the ISO week containing the local date. */
export function isoWeekStart(localDate: string): string {
  const [y, m, d] = localDate.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() - weekdayOf(localDate));
  return date.toISOString().slice(0, 10);
}

export function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60000);
}

export function overlaps(
  aStart: Date,
  aEnd: Date,
  bStart: Date,
  bEnd: Date,
): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export function timeToMinutes(t: string): number {
  const [h, m] = t.split(":").map(Number) as [number, number];
  return h * 60 + m;
}

export function minutesToTime(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}
