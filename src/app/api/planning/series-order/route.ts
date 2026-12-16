import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/** Same sequence key the planner and series-consumption use. */
function orderKey(l: { collectionOrder: number | null; broadcastDate: Date | null; recordingDate: Date | null }) {
  return l.collectionOrder ?? l.broadcastDate?.getTime() ?? l.recordingDate?.getTime() ?? Infinity;
}

/** Unaired lessons (no parts, no slots) of a continuous series, in their current planned order. */
export async function GET(req: NextRequest) {
  const seriesId = req.nextUrl.searchParams.get("seriesId");
  if (!seriesId) return NextResponse.json({ error: "seriesId required" }, { status: 400 });
  const lessons = await prisma.lesson.findMany({
    where: { seriesId, approvalStatus: { not: "used" }, lineupSlots: { none: {} }, parts: { none: {} } },
    select: { id: true, sourceRef: true, videoDurationSec: true, collectionOrder: true, broadcastDate: true, recordingDate: true },
  });
  lessons.sort((a, b) => orderKey(a) - orderKey(b) || a.id.localeCompare(b.id));
  const known = lessons.length > 1 && lessons.some((l) => Number.isFinite(orderKey(l)));
  return NextResponse.json({ orderKnown: known, lessons: lessons.map((l) => ({ id: l.id, sourceRef: l.sourceRef, videoDurationSec: l.videoDurationSec })) });
}

/** Sets the order of a continuous series' unaired lessons: collectionOrder = position (1..n), the
 *  field series-consumption and apply-day already sort by, so the real lineup follows the same order. */
export async function POST(req: NextRequest) {
  const { seriesId, lessonIds } = await req.json();
  if (!seriesId || !Array.isArray(lessonIds) || lessonIds.length === 0 || new Set(lessonIds).size !== lessonIds.length) {
    return NextResponse.json({ error: "seriesId and a list of distinct lessonIds required" }, { status: 400 });
  }
  const series = await prisma.series.findUnique({ where: { id: seriesId }, select: { consumptionMode: true } });
  if (series?.consumptionMode !== "continuous") return NextResponse.json({ error: "only continuous series have an order" }, { status: 400 });
  const found = await prisma.lesson.count({ where: { id: { in: lessonIds }, seriesId, lineupSlots: { none: {} }, parts: { none: {} } } });
  if (found !== lessonIds.length) return NextResponse.json({ error: "some lessons are not unaired lessons of this series" }, { status: 400 });
  await prisma.$transaction(lessonIds.map((id: string, i: number) => prisma.lesson.update({ where: { id }, data: { collectionOrder: i + 1 } })));
  return NextResponse.json({ ok: true, count: lessonIds.length });
}
