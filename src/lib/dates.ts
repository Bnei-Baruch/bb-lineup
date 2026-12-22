export const DAY_NAMES = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
export const EN_DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Normalize a date to the Sunday of its week at UTC midnight */
export function toWeekStart(date: Date): Date {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() - d.getUTCDay());
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

/** Format a week-start date as YYYY-MM-DD for use in URL params */
export function weekStartParam(date: Date): string {
  return toWeekStart(date).toISOString().slice(0, 10);
}

/** Parse a YYYY-MM-DD string to a Date (UTC midnight) */
/** A real calendar day "YYYY-MM-DD" (rejects shapes like 2026-13-45 that still match the pattern). */
export function isValidDay(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T00:00:00.000Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function parseWeekParam(param: string): Date {
  return new Date(param + "T00:00:00.000Z");
}

/** Get the current week's Sunday as a YYYY-MM-DD string */
export function currentWeekParam(): string {
  return weekStartParam(new Date());
}

/** Convert an ISO-8601 timestamp to seconds-since-midnight in Asia/Jerusalem */
export function isoToIsraelSec(iso: string): number {
  const d = new Date(iso);
  const parts = new Intl.DateTimeFormat("he", {
    timeZone: "Asia/Jerusalem",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  }).formatToParts(d);
  const h = parseInt(parts.find((p) => p.type === "hour")?.value ?? "0");
  const m = parseInt(parts.find((p) => p.type === "minute")?.value ?? "0");
  const s = parseInt(parts.find((p) => p.type === "second")?.value ?? "0");
  return h * 3600 + m * 60 + s;
}

/** ISO timestamp of a wall-clock time today in Israel ("HH:MM" or "HH:MM:SS"). Tries both Israeli
 *  offsets, winter (+02:00) and summer (+03:00), and keeps the one that reads back as the same time. */
export function israelTimeTodayToIso(time: string): string | null {
  const m = time.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const [h, min, s] = [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
  if (h > 23 || min > 59 || s > 59) return null;
  const wanted = h * 3600 + min * 60 + s;
  for (const offsetHours of [2, 3]) {
    const iso = new Date(todayInIsrael().getTime() + (wanted - offsetHours * 3600) * 1000).toISOString();
    if (isoToIsraelSec(iso) === wanted) return iso;
  }
  return null;
}

/** Today's date in Asia/Jerusalem, as a UTC-midnight Date (avoids off-by-one near midnight on UTC servers) */
export function todayInIsrael(): Date {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")!.value;
  const m = parts.find((p) => p.type === "month")!.value;
  const d = parts.find((p) => p.type === "day")!.value;
  return new Date(`${y}-${m}-${d}T00:00:00.000Z`);
}

/** Format a date as DD.MM.YY */
export function formatDate(date: Date | string): string {
  const d = new Date(date);
  const day = String(d.getUTCDate()).padStart(2, "0");
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  const year = String(d.getUTCFullYear()).slice(2);
  return `${day}.${month}.${year}`;
}

/** Get the date of a specific day within a week */
export function dayDate(weekStart: Date, dayOfWeek: number): Date {
  const d = new Date(weekStart);
  d.setUTCDate(d.getUTCDate() + dayOfWeek);
  return d;
}

/** Hebrew/English part-of-day label derived from a session's "HH:MM[:SS]" broadcast start time */
export function timeOfDayLabel(time: string | null | undefined): { he: string; en: string } {
  const hour = time ? parseInt(time.split(":")[0], 10) : NaN;
  if (isNaN(hour)) return { he: "שיעור", en: "Lesson" };
  if (hour < 12) return { he: "בוקר", en: "Morning" };
  if (hour < 17) return { he: "צהריים", en: "Afternoon" };
  if (hour < 21) return { he: "ערב", en: "Evening" };
  return { he: "לילה", en: "Night" };
}

/** YYYY-MM-DD of a UTC-midnight date */
export function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Add whole days to a UTC-midnight date */
export function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

/** First (UTC midnight) and last day of the month containing `date` */
export function monthRange(date: Date): { from: Date; to: Date } {
  const from = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  const to = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
  return { from, to };
}

/** Jan 1 – Dec 31 of the year containing `date` */
export function yearRange(date: Date): { from: Date; to: Date } {
  const y = date.getUTCFullYear();
  return { from: new Date(Date.UTC(y, 0, 1)), to: new Date(Date.UTC(y, 11, 31)) };
}

/** Sunday-start week range containing `date` */
export function weekRange(date: Date): { from: Date; to: Date } {
  const from = toWeekStart(date);
  return { from, to: addDays(from, 6) };
}
