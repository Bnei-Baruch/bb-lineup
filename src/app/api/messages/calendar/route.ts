import { NextRequest, NextResponse } from "next/server";
import { isoDay, todayInIsrael } from "@/lib/dates";
import { messageCalendar } from "@/lib/messages";
import { requireMessageEditor } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

const DAYS = 35;

export async function GET(req: NextRequest) {
  const who = await requireMessageEditor(req);
  if (who instanceof NextResponse) return who;
  return NextResponse.json({ days: await messageCalendar(isoDay(todayInIsrael()), DAYS) });
}
