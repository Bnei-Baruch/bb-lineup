import { NextRequest, NextResponse } from "next/server";
import { isValidDay } from "@/lib/dates";
import { dayMessages } from "@/lib/messages";
import { isLesson } from "@/lib/message-rules";

export const dynamic = "force-dynamic";

// ?date=YYYY-MM-DD&lesson= — the messages and slides of one lesson, read by the lineup's day view and /slides/today.
export async function GET(req: NextRequest) {
  const date = req.nextUrl.searchParams.get("date");
  if (!isValidDay(date)) return NextResponse.json({ error: "date (YYYY-MM-DD) required" }, { status: 400 });
  const lesson = req.nextUrl.searchParams.get("lesson") ?? "morning";
  if (!isLesson(lesson)) return NextResponse.json({ error: "unknown lesson" }, { status: 400 });
  return NextResponse.json({ date, lesson, messages: await dayMessages(date, lesson) });
}
