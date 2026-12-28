import { NextRequest, NextResponse } from "next/server";
import { addDays, isoDay, isoToIsraelSec, isValidDay, todayInIsrael } from "@/lib/dates";
import { lessonsByDate } from "@/lib/lesson-calendar";

export const dynamic = "force-dynamic";

const STAY_SEC = 15 * 60;
const seconds = (hhmm: string) => Number(hhmm.slice(0, 2)) * 3600 + Number(hhmm.slice(3, 5)) * 60;

// ?date=YYYY-MM-DD — that day's lessons. Without a date: the lesson on now, or the next one.
// A screen stays on a lesson until 15 minutes after it ends.
// Open: the narrator's and the slides' screens read it.
export async function GET(req: NextRequest) {
  const asked = req.nextUrl.searchParams.get("date");
  const byDate = await lessonsByDate();
  if (isValidDay(asked)) return NextResponse.json({ date: asked, current: null, lessons: byDate?.get(asked) ?? [] });

  const now = isoToIsraelSec(new Date().toISOString());
  const today = todayInIsrael();
  for (let i = 0; i < 7; i++) {
    const date = isoDay(addDays(today, i));
    const lessons = byDate?.get(date) ?? [];
    const current = lessons.find((l) => i > 0 || seconds(l.end) + STAY_SEC > now);
    if (current) return NextResponse.json({ date, current: current.lesson, lessons });
  }
  // no calendar: the morning lesson, today's until noon and tomorrow's after it
  return NextResponse.json({ date: isoDay(addDays(today, now >= 12 * 3600 ? 1 : 0)), current: "morning", lessons: [] });
}
