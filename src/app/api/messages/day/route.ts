import { NextRequest, NextResponse } from "next/server";
import { isValidDay } from "@/lib/dates";
import { dayMessages } from "@/lib/messages";

export const dynamic = "force-dynamic";

// ?date=YYYY-MM-DD — the messages and slides of one day, read by the lineup's day view and /slides/today.
export async function GET(req: NextRequest) {
  const date = req.nextUrl.searchParams.get("date");
  if (!isValidDay(date)) return NextResponse.json({ error: "date (YYYY-MM-DD) required" }, { status: 400 });
  return NextResponse.json({ date, messages: await dayMessages(date) });
}
