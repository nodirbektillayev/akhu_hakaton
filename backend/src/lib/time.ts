// Asia/Tashkent is UTC+5 with no DST, so a fixed offset is exact.
const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Calendar day (YYYY-MM-DD) in Tashkent for the given instant. */
export function dayKey(date: Date): string {
  return new Date(date.getTime() + TASHKENT_OFFSET_MS).toISOString().slice(0, 10);
}

/** The instant (UTC ms) at which the given Tashkent day key starts (00:00 Tashkent). */
export function dayStartMs(day: string): number {
  return Date.parse(`${day}T00:00:00Z`) - TASHKENT_OFFSET_MS;
}

/** Shift a YYYY-MM-DD day key by n days. */
export function addDays(day: string, n: number): string {
  const ms = Date.parse(`${day}T00:00:00Z`) + n * DAY_MS;
  return new Date(ms).toISOString().slice(0, 10);
}

/** The last `count` day keys ending at `endDay` (inclusive), oldest first. */
export function lastDays(endDay: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addDays(endDay, i - (count - 1)));
}
