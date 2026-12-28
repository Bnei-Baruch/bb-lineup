import { NextRequest, NextResponse } from "next/server";
import { isValidDay } from "@/lib/dates";
import { dayOrderItems, saveDayOrder } from "@/lib/messages";
import { requireMessageEditor } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

const bad = () => NextResponse.json({ error: "הבקשה לא תקינה" }, { status: 400 });
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

// ?date=YYYY-MM-DD — that day's messages in order, the ones hidden on it included.
export async function GET(req: NextRequest) {
  const who = await requireMessageEditor(req);
  if (who instanceof NextResponse) return who;
  const date = req.nextUrl.searchParams.get("date");
  if (!isValidDay(date)) return bad();
  return NextResponse.json(await dayOrderItems(date));
}

// Body: { date, ids: string[] | null, hidden: string[] } — ids null goes back to the general order.
export async function PUT(req: NextRequest) {
  const who = await requireMessageEditor(req);
  if (who instanceof NextResponse) return who;
  const body = await req.json().catch(() => null);
  if (!isValidDay(body?.date) || !(body.ids === null || strings(body.ids)) || !strings(body.hidden)) return bad();
  await saveDayOrder(body.date, body.ids, body.hidden, who.name);
  return NextResponse.json(await dayOrderItems(body.date));
}
