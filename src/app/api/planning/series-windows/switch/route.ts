import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { addDays, isValidDay, todayInIsrael } from "@/lib/dates";

const DATE_RE = { test: (s: unknown) => isValidDay(s) };

/** "From <date>, <toSeries> replaces <fromSeries>": closes fromSeries the day before and opens
 *  toSeries from <date> (open-ended). A series without windows is "active by default", so the
 *  outgoing one gets an explicit window [today, date-1]. */
export async function POST(req: NextRequest) {
  const { fromSeriesId, toSeriesId, date } = await req.json();
  if (!fromSeriesId || !toSeriesId || fromSeriesId === toSeriesId || !DATE_RE.test(date ?? "")) {
    return NextResponse.json({ error: "fromSeriesId, toSeriesId (different) and date required" }, { status: 400 });
  }
  const switchDay = new Date(date + "T00:00:00.000Z");
  const dayBefore = addDays(switchDay, -1);
  const today = todayInIsrael();

  await prisma.$transaction(async (tx) => {
    // the incoming series takes over the template slots the outgoing one filled (or filled itself as a replacement)
    const fromWins = await tx.seriesWindow.findMany({ where: { seriesId: fromSeriesId } });
    if (fromWins.length === 0) {
      // For a switch today (or earlier) the closing window starts at dayBefore, so it still ends before
      // the switch and the outgoing series is inactive from the switch date on.
      await tx.seriesWindow.create({ data: { seriesId: fromSeriesId, startDate: dayBefore < today ? dayBefore : today, endDate: dayBefore } });
    } else {
      for (const w of fromWins) {
        if (w.startDate >= switchDay) await tx.seriesWindow.delete({ where: { id: w.id } });
        else if (!w.endDate || w.endDate >= switchDay) await tx.seriesWindow.update({ where: { id: w.id }, data: { endDate: dayBefore } });
      }
    }
    // the incoming series: drop anything overlapping [date, ∞), then open from date
    const toWins = await tx.seriesWindow.findMany({ where: { seriesId: toSeriesId } });
    for (const w of toWins) {
      if (w.startDate >= switchDay) await tx.seriesWindow.delete({ where: { id: w.id } });
      else if (!w.endDate || w.endDate >= switchDay) await tx.seriesWindow.update({ where: { id: w.id }, data: { endDate: dayBefore } });
    }
    const slotSeriesId = fromWins.find((w) => w.slotSeriesId && w.startDate < switchDay && (!w.endDate || w.endDate >= switchDay))?.slotSeriesId ?? fromSeriesId;
    await tx.seriesWindow.create({ data: { seriesId: toSeriesId, startDate: switchDay, endDate: null, slotSeriesId } });
  });
  return NextResponse.json({ ok: true });
}
