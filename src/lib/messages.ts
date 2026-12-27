import type { LineupMessage } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { addDays, isoDay, parseWeekParam, toWeekStart } from "@/lib/dates";
import { dowOf, isClosingItem, isMorningSession, messagesFor, type MessageInput } from "@/lib/message-rules";
import type { CalendarDay, DayMessage, MessageDto } from "@/types/messages";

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
  return messagesFor(await messagesBetween(date, date), date);
}

/** The days ahead for the entry screen, with a mark on days whose lineup has nowhere to show the messages. */
export async function messageCalendar(from: string, days: number): Promise<CalendarDay[]> {
  const start = parseWeekParam(from);
  const dates = Array.from({ length: days }, (_, i) => isoDay(addDays(start, i)));
  const to = dates[dates.length - 1];
  const all = await messagesBetween(from, to);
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
    messages: messagesFor(all, date).map((m) => ({ id: m.id, title: m.title, hasSlide: !!m.slideFile })),
  }));
}
