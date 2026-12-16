import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isValidDay } from "@/lib/dates";

export const dynamic = "force-dynamic";

const DATE_RE = { test: (s: unknown) => isValidDay(s) };
const day = (s: string) => new Date(s + "T00:00:00.000Z");

export async function GET(req: NextRequest) {
  const seriesId = req.nextUrl.searchParams.get("seriesId");
  return NextResponse.json(await prisma.seriesWindow.findMany({ where: seriesId ? { seriesId } : {}, orderBy: { startDate: "asc" } }));
}

export async function POST(req: NextRequest) {
  const b = await req.json();
  if (!b.seriesId || !DATE_RE.test(b.startDate ?? "")) return NextResponse.json({ error: "seriesId and startDate (YYYY-MM-DD) required" }, { status: 400 });
  if (b.endDate && (!DATE_RE.test(b.endDate) || b.endDate < b.startDate)) return NextResponse.json({ error: "bad endDate" }, { status: 400 });
  const w = await prisma.seriesWindow.create({ data: { seriesId: b.seriesId, startDate: day(b.startDate), endDate: b.endDate ? day(b.endDate) : null } });
  return NextResponse.json(w, { status: 201 });
}
