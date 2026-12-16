import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isValidDay } from "@/lib/dates";

const DATE_RE = { test: (s: unknown) => isValidDay(s) };
const day = (s: string) => new Date(s + "T00:00:00.000Z");

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const b = await req.json();
  const data: { startDate?: Date; endDate?: Date | null } = {};
  if (b.startDate !== undefined) {
    if (!DATE_RE.test(b.startDate)) return NextResponse.json({ error: "bad startDate" }, { status: 400 });
    data.startDate = day(b.startDate);
  }
  if (b.endDate !== undefined) {
    if (b.endDate !== null && !DATE_RE.test(b.endDate)) return NextResponse.json({ error: "bad endDate" }, { status: 400 });
    data.endDate = b.endDate ? day(b.endDate) : null;
  }
  return NextResponse.json(await prisma.seriesWindow.update({ where: { id }, data }));
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await prisma.seriesWindow.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
