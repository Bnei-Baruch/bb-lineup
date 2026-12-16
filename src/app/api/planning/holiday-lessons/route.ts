import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { HOLIDAY_TAG_KEYS, holidayKeysOf } from "@/lib/km-tags";
import { timecodeToSeconds } from "@/lib/timecodes";

export const dynamic = "force-dynamic";

/**
 * Library lessons tagged (KabbalaMedia holiday tag, saved on the lesson at import) for the given
 * holiday keys, to suggest on a holiday day. All tagged lessons are returned with their status
 * (approval, already aired) and ranked; the person decides, so nothing is hidden.
 */
export async function GET(req: NextRequest) {
  const keys = (req.nextUrl.searchParams.get("keys") ?? "").split(",").filter(Boolean);
  const tagIds = Object.entries(HOLIDAY_TAG_KEYS).filter(([, k]) => keys.includes(k)).map(([id]) => id);
  if (tagIds.length === 0) return NextResponse.json({ lessons: [] });

  const tagged = { OR: tagIds.map((id) => ({ kmTagIds: { contains: id } })) };
  const select = {
    id: true, sourceRef: true, recordingDate: true, videoDurationSec: true, startTimecode: true, endTimecode: true,
    articleReadingSec: true, kmTagIds: true, approvalStatus: true, series: { select: { name: true, color: true } },
    _count: { select: { lineupSlots: true } },
  };
  const [rows, pinned] = await Promise.all([
    prisma.lesson.findMany({ where: tagged, select, take: 400 }),
    prisma.planEntry.findMany({ where: { kind: "holiday", lessonId: { not: null } }, select: { lessonId: true, date: true } }),
  ]);
  const pinnedOn = new Map<string, string>();
  for (const p of pinned) if (p.lessonId) pinnedOn.set(p.lessonId, p.date.toISOString().slice(0, 10));

  const lessons = rows.map((l) => {
    const cut = l.startTimecode && l.endTimecode ? Math.max(0, timecodeToSeconds(l.endTimecode) - timecodeToSeconds(l.startTimecode)) : 0;
    return {
      id: l.id,
      sourceRef: l.sourceRef,
      recordingDate: l.recordingDate ? l.recordingDate.toISOString().slice(0, 10) : null,
      durationSec: (cut || l.videoDurationSec || 0) + (l.articleReadingSec ?? 0),
      series: l.series?.name ?? null,
      holidays: holidayKeysOf(l.kmTagIds).filter((k) => keys.includes(k)),
      status: l.approvalStatus,
      aired: l._count.lineupSlots > 0,
      pinnedOn: pinnedOn.get(l.id) ?? null,
    };
  });
  // Best suggestions first: approved and not yet broadcast, then waiting for approval, then material
  // that already aired (holiday material is reused year to year, so it stays visible but last).
  const rank = (l: { status: string; aired: boolean }) => (l.aired ? 2 : l.status === "approved" ? 0 : 1);
  lessons.sort((a, b) => rank(a) - rank(b) || b.holidays.length - a.holidays.length || (b.recordingDate ?? "").localeCompare(a.recordingDate ?? ""));
  return NextResponse.json({ lessons });
}
