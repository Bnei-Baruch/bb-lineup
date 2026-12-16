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
  // Removing events that left the feed is only safe when the feed looks sane: an empty or sharply
  // smaller feed is an outage / schema change, and deleting would also drop admin-set regularMode etc.
  const stale = Array.from(existing).filter((id) => !seen.has(id));
  const feedLooksBroken = events.length === 0 || (existing.size >= 10 && stale.length > existing.size / 2);
  if (stale.length && !feedLooksBroken) await prisma.calendarEvent.deleteMany({ where: { id: { in: stale } } });

  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const upcoming = await prisma.calendarEvent.count({ where: { date: { gte: today } } });
  return NextResponse.json({ fetched: events.length, created, updated, removed: feedLooksBroken ? 0 : stale.length, skippedRemoval: feedLooksBroken ? stale.length : 0, upcoming });
}
