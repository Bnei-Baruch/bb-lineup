import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { fetchKliEvents } from "@/lib/events-client";

export const dynamic = "force-dynamic";

/** Pulls special events/holidays from events.kli.one into CalendarEvent. Only feed-owned fields
 *  are updated on existing rows — admin-set isHoliday / regularMode / continueSeriesIds survive. */
export async function POST() {
  let events;
  try {
    events = await fetchKliEvents();
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "fetch failed" }, { status: 502 });
  }

  const existing = new Set(
    (await prisma.calendarEvent.findMany({ where: { source: "kli" }, select: { id: true } })).map((e) => e.id)
  );
  let created = 0, updated = 0;
  const seen = new Set<string>();
  for (const ev of events) {
    seen.add(ev.id);
    const { isHoliday, regularMode, ...feed } = ev;
    if (existing.has(ev.id)) {
      await prisma.calendarEvent.update({ where: { id: ev.id }, data: { ...feed, syncedAt: new Date() } });
      updated++;
    } else {
      await prisma.calendarEvent.create({ data: { ...feed, isHoliday, regularMode, source: "kli" } });
      created++;
    }
  }
  const stale = Array.from(existing).filter((id) => !seen.has(id));
  if (stale.length) await prisma.calendarEvent.deleteMany({ where: { id: { in: stale } } });

  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const upcoming = await prisma.calendarEvent.count({ where: { date: { gte: today } } });
  return NextResponse.json({ fetched: events.length, created, updated, removed: stale.length, upcoming });
}
