import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function POST(req: NextRequest) {
  const b = await req.json();
  if (!b.date) return NextResponse.json({ error: "date required" }, { status: 400 });
  const date = new Date(b.date + "T00:00:00.000Z");
  // One pin and one skip per (day, series): a new one replaces the old.
  if ((b.kind === "lesson" || b.kind === "skip") && b.seriesId) {
    await prisma.planEntry.deleteMany({ where: { date, kind: b.kind, seriesId: b.seriesId } });
    // skipping a series for a day also drops any lesson pinned for it that day
    if (b.kind === "skip") await prisma.planEntry.deleteMany({ where: { date, kind: "lesson", seriesId: b.seriesId } });
  }
  const entry = await prisma.planEntry.create({
    data: {
      date: new Date(b.date + "T00:00:00.000Z"),
      sessionIndex: b.sessionIndex ?? 0,
      kind: b.kind ?? "note",
      seriesId: b.seriesId ?? null,
      lessonId: b.lessonId ?? null,
      lessonPartId: b.lessonPartId ?? null,
      label: b.label ?? null,
      notes: b.notes ?? null,
      pinned: b.pinned ?? b.kind === "lesson",
    },
  });
  return NextResponse.json(entry, { status: 201 });
}
