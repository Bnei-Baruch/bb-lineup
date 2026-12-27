import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { parseMessageInput } from "@/lib/message-rules";
import { toDto, toRow } from "@/lib/messages";
import { requireMessageEditor } from "@/lib/server-auth";

const GONE = () => NextResponse.json({ error: "ההודעה כבר לא קיימת" }, { status: 404 });

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const who = await requireMessageEditor(req);
  if (who instanceof NextResponse) return who;
  const { id } = await params;
  const input = parseMessageInput(await req.json().catch(() => null));
  if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 });
  const { count } = await prisma.lineupMessage.updateMany({ where: { id }, data: { ...toRow(input.value), updatedBy: who.name } });
  const row = count ? await prisma.lineupMessage.findUnique({ where: { id } }) : null;
  return row ? NextResponse.json({ message: toDto(row) }) : GONE();
}

// The picture stays on disk, so a message deleted by mistake can be entered again from a backup.
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const who = await requireMessageEditor(req);
  if (who instanceof NextResponse) return who;
  const { id } = await params;
  await prisma.lineupMessage.deleteMany({ where: { id } });
  return NextResponse.json({ ok: true });
}
