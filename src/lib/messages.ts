import type { LineupMessage } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { addDays, isoDay, parseWeekParam, toWeekStart } from "@/lib/dates";
import { appliesOn, dowOf, isClosingItem, isMorningSession, messagesFor, type MessageInput } from "@/lib/message-rules";
import type { CalendarDay, DayMessage, DayOrder, MessageDto } from "@/types/messages";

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
    skipDates: parseList<string>(m.skipDates), sortOrder: m.sortOrder, updatedBy: m.updatedBy,
  };
}

export const toRow = (v: MessageInput) => ({
  ...v, daysOfWeek: JSON.stringify(v.daysOfWeek), skipDates: JSON.stringify(v.skipDates),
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

/** What the narrator reads, and the slides shown, on one day. */
export async function dayMessages(date: string): Promise<DayMessage[]> {
  const [all, orders] = await Promise.all([messagesBetween(date, date), dayOrders(date, date)]);
  return inOrder(messagesFor(all, date), orders.get(date));
}

/** The days in the range that have their own order. */
async function dayOrders(from: string, to: string): Promise<Map<string, string[]>> {
  const rows = await prisma.lineupMessageOrder.findMany({ where: { date: { gte: from, lte: to } } });
  return new Map(rows.map((r) => [r.date, parseList<string>(r.ids)]));
}

/** Sorts by the day's own order. A message added after the day was ordered goes last. */
function inOrder<T extends { id: string }>(items: T[], ids: string[] | undefined): T[] {
  if (!ids) return items;
  const at = (id: string) => (ids.includes(id) ? ids.indexOf(id) : ids.length);
  return [...items].sort((a, b) => at(a.id) - at(b.id));
}

/** Everything that falls on the day, hidden or not, for the day's order dialog. */
export async function dayOrderItems(date: string): Promise<DayOrder> {
  const [all, orders] = await Promise.all([messagesBetween(date, date), dayOrders(date, date)]);
  const items = all
    .filter((m) => appliesOn({ ...m, skipDates: [] }, date))
    .map((m) => ({ id: m.id, title: m.title, hidden: m.skipDates.includes(date) }));
  return { items: inOrder(items, orders.get(date)), custom: orders.has(date) };
}

/** `hidden` is kept in each message's skipDates, so /messages shows the same thing. */
export async function saveDayOrder(date: string, ids: string[] | null, hidden: string[], by: string): Promise<void> {
  const falls = (await messagesBetween(date, date)).filter((m) => appliesOn({ ...m, skipDates: [] }, date));
  for (const m of falls) {
    const hide = hidden.includes(m.id);
    if (hide === m.skipDates.includes(date)) continue;
    const skipDates = hide ? [...m.skipDates, date].sort() : m.skipDates.filter((d) => d !== date);
    await prisma.lineupMessage.updateMany({ where: { id: m.id }, data: { skipDates: JSON.stringify(skipDates), updatedBy: by } });
  }
  if (ids === null) {
    await prisma.lineupMessageOrder.deleteMany({ where: { date } });
    return;
  }
  const data = { ids: JSON.stringify(ids), updatedBy: by };
  await prisma.lineupMessageOrder.upsert({ where: { date }, create: { date, ...data }, update: data });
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
      const ok = isMorningSession(0, d.broadcastStartTime) && d.slots.some(isClosingItem);
      state.set(isoDay(addDays(l.weekStart, d.dayOfWeek)), ok ? "ok" : "missing");
    }
  }
  return dates.map((date) => ({
    date, dow: dowOf(date), lineup: state.get(date) ?? "unbuilt",
    messages: inOrder(messagesFor(all, date), orders.get(date)).map((m) => ({ id: m.id, title: m.title, hasSlide: !!m.slideFile })),
  }));
}
