// The day's lessons as published on events.kli.one. Only the server reads it (the feed is several MB).
import { lessonOfTime } from "@/lib/message-rules";
import { padTime, type RawKliEvent } from "@/lib/events-client";
import type { CalendarLesson } from "@/types/messages";

const URL = process.env.EVENTS_API_URL ?? "https://events.kli.one/api/events";
const TTL_MS = 60 * 60_000;
const RETRY_MS = 5 * 60_000;

let cache: { at: number; byDate: Map<string, CalendarLesson[]> } | null = null;
let failedAt = 0;
let loading: Promise<void> | null = null;

async function load(): Promise<void> {
  const res = await fetch(URL, { cache: "no-store", signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`events.kli.one: ${res.status}`);
  const byDate = new Map<string, CalendarLesson[]>();
  for (const e of (await res.json()) as RawKliEvent[]) {
    const title = e.title?.he?.replace(/\s+/g, " ").trim() ?? "";
    const start = padTime(e.startTime);
    if (e.private || !e.date || !start || !/שיעור|קורס/.test(title) || title.startsWith("הכנה") || title.includes("זוהר")) continue; // the Zohar lesson is a recording
    const list = byDate.get(e.date) ?? [];
    list.push({ lesson: lessonOfTime(start, title), start, end: padTime(e.endTime) ?? start, title });
    byDate.set(e.date, list);
  }
  byDate.forEach((list) => list.sort((a, b) => a.start.localeCompare(b.start)));
  cache = { at: Date.now(), byDate };
}

/** The lessons of each day, or null when the calendar was never read. An old copy is better than none. */
export async function lessonsByDate(): Promise<Map<string, CalendarLesson[]> | null> {
  if ((!cache || Date.now() - cache.at > TTL_MS) && Date.now() - failedAt > RETRY_MS) {
    loading ??= load()
      .catch((e) => { failedAt = Date.now(); console.error("[lessons]", e instanceof Error ? e.message : e); })
      .finally(() => { loading = null; });
    if (!cache) await loading;
  }
  return cache?.byDate ?? null;
}
