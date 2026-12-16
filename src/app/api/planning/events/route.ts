import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const from = req.nextUrl.searchParams.get("from");
  const to = req.nextUrl.searchParams.get("to");
  const where = from && to ? { isPrivate: false, date: { lte: new Date(to + "T00:00:00.000Z") }, OR: [{ endDate: null, date: { gte: new Date(from + "T00:00:00.000Z") } }, { endDate: { gte: new Date(from + "T00:00:00.000Z") } }] } : {};
  return NextResponse.json(await prisma.calendarEvent.findMany({ where: from && to ? where : { isPrivate: false }, orderBy: { date: "asc" } }));
}

/** Manual event (holiday/congress not in the feed). */
export async function POST(req: NextRequest) {
  const b = await req.json();
  if (!b.date || !b.titleHe) return NextResponse.json({ error: "date and titleHe required" }, { status: 400 });
  const ev = await prisma.calendarEvent.create({
    data: {
      id: `manual-${crypto.randomUUID()}`,
      source: "manual",
      date: new Date(b.date + "T00:00:00.000Z"),
      endDate: b.endDate && b.endDate !== b.date ? new Date(b.endDate + "T00:00:00.000Z") : null,
      allDay: true,
      titleHe: b.titleHe,
      isHoliday: !!b.isHoliday,
      regularMode: b.regularMode ?? "skip",
    },
  });
  return NextResponse.json(ev, { status: 201 });
}
