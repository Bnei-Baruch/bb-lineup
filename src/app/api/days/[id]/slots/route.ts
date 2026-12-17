import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { syncDayReviewSafe } from "@/lib/review";
import { slotWithLessonInclude, withLessonTimecodes, withPartTypeLabels } from "@/lib/slot-includes";

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { count } = await prisma.lineupSlot.deleteMany({ where: { dayId: id } });
  await syncDayReviewSafe(id);
  return NextResponse.json({ deleted: count });
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const slots = await prisma.lineupSlot.findMany({
    where: { dayId: id },
    orderBy: { sortOrder: "asc" },
    include: slotWithLessonInclude,
  });
  return NextResponse.json(await withPartTypeLabels(await withLessonTimecodes(prisma, slots)));
}
