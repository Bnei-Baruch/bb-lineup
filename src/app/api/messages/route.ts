import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { parseMessageInput } from "@/lib/message-rules";
import { listMessages, toDto, toRow } from "@/lib/messages";
import { requireMessageEditor } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const who = await requireMessageEditor(req);
  if (who instanceof NextResponse) return who;
  return NextResponse.json({ messages: await listMessages() });
}

export async function POST(req: NextRequest) {
  const who = await requireMessageEditor(req);
  if (who instanceof NextResponse) return who;
  const input = parseMessageInput(await req.json().catch(() => null));
  if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 });
  const last = await prisma.lineupMessage.findFirst({ orderBy: { sortOrder: "desc" }, select: { sortOrder: true } });
  const row = await prisma.lineupMessage.create({
    data: { ...toRow(input.value), sortOrder: (last?.sortOrder ?? -1) + 1, updatedBy: who.name },
  });
  return NextResponse.json({ message: toDto(row) }, { status: 201 });
}
