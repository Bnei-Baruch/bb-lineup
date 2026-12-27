import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { listMessages } from "@/lib/messages";
import { requireMessageEditor } from "@/lib/server-auth";

// Body: { ids: string[] } — every message in its new order. One the sender didn't know about goes last.
export async function POST(req: NextRequest) {
  const who = await requireMessageEditor(req);
  if (who instanceof NextResponse) return who;
  const body = await req.json().catch(() => null);
  if (!Array.isArray(body?.ids)) return NextResponse.json({ error: "הבקשה לא תקינה" }, { status: 400 });
  const known = (await listMessages()).map((m) => m.id);
  const sent = (Array.from(new Set(body.ids)) as unknown[]).filter((id): id is string => known.includes(id as string));
  const order = [...sent, ...known.filter((id) => !sent.includes(id))];
  await prisma.$transaction(order.map((id, sortOrder) => prisma.lineupMessage.updateMany({ where: { id }, data: { sortOrder } })));
  return NextResponse.json({ messages: await listMessages() });
}
