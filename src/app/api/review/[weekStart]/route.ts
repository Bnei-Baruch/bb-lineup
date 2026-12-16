import { NextResponse } from "next/server";
import { isValidDay } from "@/lib/dates";
import { loadWeekReview } from "@/lib/review";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ weekStart: string }> }) {
  const { weekStart } = await params;
  if (!isValidDay(weekStart)) return NextResponse.json({ error: "invalid weekStart" }, { status: 400 });
  return NextResponse.json(await loadWeekReview(weekStart));
}
