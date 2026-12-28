import type { LineupMessage } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { addDays, isoDay, parseWeekParam, toWeekStart } from "@/lib/dates";
import { appliesOn, dowOf, isClosingItem, lessonOfSession, LESSONS, messagesFor, type MessageInput } from "@/lib/message-rules";
import type { CalendarDay, DayMessage, DayOrder, Lesson, MessageDto } from "@/types/messages";

function parseList<T>(json: string): T[] {
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function toDto(m: LineupMessage): MessageDto {
  return {
    id: m.id, title: m.title, text: m.text, slideFile: m.slideFile,
    daysOfWeek: parseList<number>(m.daysOfWeek), startDate: m.startDate, endDate: m.endDate,
    skipDates: parseList<string>(m.skipDates), sortOrder: m.sortOrder, updatedBy: m.updatedBy, lessons: parseList<Lesson>(m.lessons),
  };
}

export const toRow = (v: MessageInput) => ({
  ...v, daysOfWeek: JSON.stringify(v.daysOfWeek), skipDates: JSON.stringify(v.skipDates), lessons: JSON.stringify(v.lessons),
});

export async function listMessages(): Promise<MessageDto[]> {
  const rows = await prisma.lineupMessage.findMany({ orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] });
  return rows.map(toDto);
}

async function messagesBetween(from: string, to: string): Promise<MessageDto[]> {
  const rows = await prisma.lineupMessage.findMany({
    where: { startDate: { lte: to }, endDate: { gte: from } },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  return rows.map(toDto);
}

interface Order { ids: string[]; hidden: string[] }

const orderKey = (date: string, lesson: Lesson) => `${date} ${lesson}`;

/** The orders and hidden messages of the lessons in the range. */
async function dayOrders(from: string, to: string): Promise<Map<string, Order>> {
  const rows = await prisma.lineupMessageOrder.findMany({ where: { date: { gte: from, lte: to } } });
  return new Map(rows.map((r) => [orderKey(r.date, r.lesson as Lesson), { ids: parseList<string>(r.ids), hidden: parseList<string>(r.hidden) }]));
}

/** Sorts by the lesson's own order. A message added after it was ordered goes last. */
function inOrder<T extends { id: string }>(items: T[], ids: string[] | undefined): T[] {
  if (!ids?.length) return items;
  const at = (id: string) => (ids.includes(id) ? ids.indexOf(id) : ids.length);
  return [...items].sort((a, b) => at(a.id) - at(b.id));
}

function shown(all: MessageDto[], date: string, lesson: Lesson, order: Order | undefined): DayMessage[] {
  return inOrder(messagesFor(all, date, lesson), order?.ids).filter((m) => !order?.hidden.includes(m.id));
}

/** What the narrator reads, and the slides shown, in one lesson. */
export async function dayMessages(date: string, lesson: Lesson): Promise<DayMessage[]> {
  const [all, orders] = await Promise.all([messagesBetween(date, date), dayOrders(date, date)]);
  return shown(all, date, lesson, orders.get(orderKey(date, lesson)));
}

/** Everything that falls in the lesson, hidden or not, for its order dialog. */
export async function dayOrderItems(date: string, lesson: Lesson): Promise<DayOrder> {
  const [all, orders] = await Promise.all([messagesBetween(date, date), dayOrders(date, date)]);
  const order = orders.get(orderKey(date, lesson));
  const items = messagesFor(all, date, lesson).map((m) => ({ id: m.id, title: m.title, hidden: !!order?.hidden.includes(m.id) }));
  return { items: inOrder(items, order?.ids), custom: !!order?.ids.length };
}

/** ids null goes back to the general order; what is hidden stays as sent. */
export async function saveDayOrder(date: string, lesson: Lesson, ids: string[] | null, hidden: string[], by: string): Promise<void> {
  const where = { date_lesson: { date, lesson } };
  if (ids === null && hidden.length === 0) {
    await prisma.lineupMessageOrder.deleteMany({ where: { date, lesson } });
    return;
  }
  const data = { ids: JSON.stringify(ids ?? []), hidden: JSON.stringify(hidden), updatedBy: by };
  await prisma.lineupMessageOrder.upsert({ where, create: { date, lesson, ...data }, update: data });
}

/** The days ahead for the entry screen, with a mark on days whose lineup has nowhere to show the messages. */
export async function messageCalendar(from: string, days: number): Promise<CalendarDay[]> {
  const start = parseWeekParam(from);
  const dates = Array.from({ length: days }, (_, i) => isoDay(addDays(start, i)));
  const to = dates[dates.length - 1];
  const [all, orders] = await Promise.all([messagesBetween(from, to), dayOrders(from, to)]);
  const lineups = await prisma.lineup.findMany({
    where: { weekStart: { gte: toWeekStart(start), lte: parseWeekParam(to) } },
    select: {
      weekStart: true,
      days: {
        where: { sessionIndex: 0 },
        select: { dayOfWeek: true, broadcastStartTime: true, slots: { select: { label: true, component: { select: { name: true } } } } },
      },
    },
  });
  const state = new Map<string, "ok" | "missing">();
  for (const l of lineups) {
    for (const d of l.days) {
      if (d.slots.length === 0) continue; // the week exists, but this day isn't built yet
      const ok = lessonOfSession(0, d.broadcastStartTime) === "morning" && d.slots.some(isClosingItem);
      state.set(isoDay(addDays(l.weekStart, d.dayOfWeek)), ok ? "ok" : "missing");
    }
  }
  return dates.map((date) => ({
    date, dow: dowOf(date), lineup: state.get(date) ?? "unbuilt",
    // every lesson of the day, each message once, in the order of the first lesson that shows it
    messages: Array.from(new Map(LESSONS.flatMap((l) => shown(all, date, l, orders.get(orderKey(date, l))).map((m) => [m.id, m] as const))).values())
      .map((m) => ({ id: m.id, title: m.title, hasSlide: !!m.slideFile, lessons: LESSONS.filter((l) => shown(all, date, l, orders.get(orderKey(date, l))).some((x) => x.id === m.id)) })),
  }));
}
