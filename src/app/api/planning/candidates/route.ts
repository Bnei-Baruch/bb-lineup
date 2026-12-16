import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { timecodeToSeconds } from "@/lib/timecodes";

export const dynamic = "force-dynamic";

const LESSON_SELECT = {
  id: true, sourceRef: true, videoDurationSec: true, articleReadingSec: true, collectionOrder: true,
  recordingDate: true, startTimecode: true, endTimecode: true,
  parts: { orderBy: { partNumber: "asc" as const }, select: { id: true, partNumber: true, startTimecode: true, endTimecode: true, broadcastDate: true } },
};

type RawLesson = {
  id: string; sourceRef: string | null; videoDurationSec: number | null; articleReadingSec: number | null;
  recordingDate: Date | null; startTimecode: string | null; endTimecode: string | null;
  parts: { id: string; partNumber: number; startTimecode: string | null; endTimecode: string | null; broadcastDate: Date | null }[];
};

const cut = (a: string | null, b: string | null) => (a && b ? Math.max(0, timecodeToSeconds(b) - timecodeToSeconds(a)) : null);

/** What the picker shows per lesson: recording date and length (video + article reading for a
 *  pickable series, as the planner counts it; the lesson's own IN/OUT cut if it has one). */
function shape(l: RawLesson, withArticle: boolean) {
  const video = cut(l.startTimecode, l.endTimecode) ?? l.videoDurationSec ?? 0;
  const article = withArticle ? l.articleReadingSec ?? 0 : 0;
  return {
    id: l.id,
    sourceRef: l.sourceRef,
    recordingDate: l.recordingDate ? l.recordingDate.toISOString().slice(0, 10) : null,
    durationSec: video + article,
    parts: l.parts.map((p, i) => ({
      id: p.id,
      partNumber: p.partNumber,
      date: p.broadcastDate ? p.broadcastDate.toISOString().slice(0, 10) : null,
      durationSec: (cut(p.startTimecode, p.endTimecode) ?? 0) + (i === 0 ? article : 0),
    })),
  };
}

/** Lessons of a series that can still be pinned to a future day.
 *  Pickable series: approved lessons not yet in any lineup.
 *  Continuous series: any lesson (parts: any part) that has not aired — approval is not required,
 *  matching how the series is consumed in order. */
export async function GET(req: NextRequest) {
  const seriesId = req.nextUrl.searchParams.get("seriesId");
  if (!seriesId) return NextResponse.json({ error: "seriesId required" }, { status: 400 });
  const series = await prisma.series.findUnique({ where: { id: seriesId }, select: { consumptionMode: true } });
  if (!series) return NextResponse.json({ error: "Series not found" }, { status: 404 });

  if (series.consumptionMode !== "continuous") {
    const lessons = await prisma.lesson.findMany({
      where: { seriesId, approvalStatus: { not: "used" }, lineupSlots: { none: {} } },
      select: LESSON_SELECT,
      orderBy: { sourceRef: "asc" },
      take: 300,
    });
    return NextResponse.json(lessons.map((l) => shape(l, true)));
  }

  const lessons = await prisma.lesson.findMany({
    where: { seriesId, approvalStatus: { not: "used" } },
    select: LESSON_SELECT,
    orderBy: [{ collectionOrder: "asc" }, { sourceRef: "asc" }],
    take: 500,
  });
  const slots = await prisma.lineupSlot.findMany({
    where: { lessonId: { in: lessons.map((l) => l.id) } },
    select: { lessonId: true, lessonPartId: true },
  });
  const usedLessons = new Set(slots.map((s) => s.lessonId));
  const usedParts = new Set(slots.map((s) => s.lessonPartId).filter((x): x is string => !!x));
  const out = lessons
    .map((l) => shape(l.parts.length > 0 ? { ...l, parts: l.parts.filter((p) => !usedParts.has(p.id)) } : l, false))
    .filter((l) => (l.parts.length > 0 ? true : !usedLessons.has(l.id)));
  return NextResponse.json(out);
}
