// Pure rules for the closing messages, shared by the server and the screens (no database here).
import { DAY_NAMES, isValidDay } from "@/lib/dates";
import type { DayMessage, Lesson, MessageDto } from "@/types/messages";

/** The lineup item that shows the messages. */
export const CLOSING_ITEM = "הודעות לסיום";
export const DAY_TOKEN = "{יום}";
export const DATE_TOKEN = "{תאריך}";
export const SLIDE_FILE = /^[0-9a-f-]{36}\.(png|jpg|webp)$/;

export const slideUrl = (file: string) => `/api/messages/slide/${file}`;

export function isClosingItem(slot: { label: string | null; component?: { name: string } | null }): boolean {
  return slot.component?.name?.trim() === CLOSING_ITEM || slot.label?.trim() === CLOSING_ITEM;
}

export const LESSONS: Lesson[] = ["morning", "noon", "evening"];
export const LESSON_NAMES: Record<Lesson, string> = { morning: "בוקר", noon: "צהריים", evening: "ערב" };
export const isLesson = (v: unknown): v is Lesson => LESSONS.includes(v as Lesson);

const hourOf = (time: string | null | undefined) => (time ? parseInt(time.split(":")[0], 10) : NaN);

/** The kind of a calendar lesson: by its hour, evening from 16:00, unless its name says noon
 *  (Shabbat's noon lesson starts at 16:00). */
export function lessonOfTime(start: string, title: string): Lesson {
  const hour = hourOf(start);
  if (hour < 12) return "morning";
  return hour < 16 || /צו?הריים/.test(title) ? "noon" : "evening";
}

/** The kind of a lineup session. A later session with no start time, or an early one, has none. */
export function lessonOfSession(sessionIndex: number, startTime: string | null | undefined): Lesson | null {
  const hour = hourOf(startTime);
  if (Number.isNaN(hour)) return sessionIndex === 0 ? "morning" : null;
  if (hour < 12) return sessionIndex === 0 ? "morning" : null;
  return hour < 17 ? "noon" : "evening";
}

/** Weekday (0=Sun) of a "YYYY-MM-DD" day. */
export const dowOf = (date: string) => new Date(date + "T00:00:00.000Z").getUTCDay();

export function appliesOn(m: Pick<MessageDto, "daysOfWeek" | "startDate" | "endDate" | "skipDates">, date: string): boolean {
  return m.startDate <= date && date <= m.endDate && m.daysOfWeek.includes(dowOf(date)) && !m.skipDates.includes(date);
}

/** {יום} becomes "יום ראשון" ("שבת" on Saturday) and {תאריך} becomes "27.12.2026". */
export function fillDate(text: string, date: string): string {
  const dow = dowOf(date);
  const [y, m, d] = date.split("-").map(Number);
  return text
    .split(DAY_TOKEN).join(dow === 6 ? DAY_NAMES[6] : `יום ${DAY_NAMES[dow]}`)
    .split(DATE_TOKEN).join(`${d}.${m}.${y}`);
}

export function messagesFor(all: MessageDto[], date: string, lesson: Lesson): DayMessage[] {
  return all
    .filter((m) => appliesOn(m, date) && m.lessons.includes(lesson))
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((m) => ({ id: m.id, title: m.title, text: fillDate(m.text, date), slideFile: m.slideFile }));
}

export type MessageInput = Omit<MessageDto, "id" | "sortOrder" | "updatedBy">;

/** Checks what the form sent. The error is shown to the person as it is. */
export function parseMessageInput(body: unknown): { ok: true; value: MessageInput } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  if (!body || typeof body !== "object") return fail("הבקשה לא תקינה");
  const b = body as Record<string, unknown>;
  const title = typeof b.title === "string" ? b.title.trim() : "";
  const text = typeof b.text === "string" ? b.text.trim() : "";
  const slideFile = b.slideFile == null || b.slideFile === "" ? null : String(b.slideFile);
  if (!title) return fail("חסר שם קצר להודעה");
  if (title.length > 120) return fail("השם ארוך מדי");
  if (text.length > 5000) return fail("הטקסט ארוך מדי");
  if (slideFile && !SLIDE_FILE.test(slideFile)) return fail("השקופית לא תקינה");
  if (!text && !slideFile) return fail("צריך טקסט לקריין או שקופית");
  const daysOfWeek = Array.isArray(b.daysOfWeek) ? Array.from(new Set(b.daysOfWeek)).sort() as number[] : [];
  if (!daysOfWeek.length || daysOfWeek.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) return fail("צריך לסמן לפחות יום אחד");
  if (!isValidDay(b.startDate) || !isValidDay(b.endDate)) return fail("חסר תאריך התחלה או סיום");
  if (b.endDate < b.startDate) return fail("תאריך הסיום מוקדם מתאריך ההתחלה");
  const skipDates = Array.isArray(b.skipDates) ? (Array.from(new Set(b.skipDates)) as unknown[]) : [];
  if (skipDates.length > 200 || !skipDates.every(isValidDay)) return fail("אחד התאריכים לדילוג לא תקין");
  const lessons = LESSONS.filter((l) => Array.isArray(b.lessons) && b.lessons.includes(l));
  if (!lessons.length) return fail("צריך לסמן לפחות שיעור אחד");
  const value: MessageInput = {
    title, text, slideFile, lessons, daysOfWeek, startDate: b.startDate, endDate: b.endDate, skipDates: (skipDates as string[]).sort(),
  };
  if (!hasAnyDay(value)) return fail("אין אף יום כזה בטווח התאריכים שנבחר");
  return { ok: true, value };
}

/** At least one real date in the range falls on a chosen weekday and isn't skipped. */
function hasAnyDay(m: MessageInput): boolean {
  // one week plus one more per skipped date is always enough to find a day, if there is one
  let t = Date.parse(m.startDate + "T00:00:00.000Z");
  for (let i = 0; i < 7 * (m.skipDates.length + 1); i++, t += 86400000) {
    const date = new Date(t).toISOString().slice(0, 10);
    if (date > m.endDate) return false;
    if (appliesOn(m, date)) return true;
  }
  return false;
}
