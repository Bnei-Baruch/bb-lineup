import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

const MODES = ["skip", "continue", "partial"];

/** Admin toggles: regularMode, continueSeriesIds, isHoliday. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const b = await req.json();
  const data: Record<string, unknown> = {};
  if (b.regularMode !== undefined) {
    if (!MODES.includes(b.regularMode)) return NextResponse.json({ error: "bad regularMode" }, { status: 400 });
    data.regularMode = b.regularMode;
  }
  if (b.continueSeriesIds !== undefined) data.continueSeriesIds = b.continueSeriesIds ? JSON.stringify(b.continueSeriesIds) : null;
  if (b.isHoliday !== undefined) data.isHoliday = !!b.isHoliday;
  return NextResponse.json(await prisma.calendarEvent.update({ where: { id }, data }));
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ev = await prisma.calendarEvent.findUnique({ where: { id } });
  if (ev?.source !== "manual") return NextResponse.json({ error: "only manual events can be deleted" }, { status: 400 });
  await prisma.calendarEvent.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
