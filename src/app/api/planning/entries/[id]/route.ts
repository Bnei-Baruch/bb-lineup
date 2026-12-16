import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const b = await req.json();
  const data: Record<string, unknown> = {};
  for (const k of ["kind", "seriesId", "lessonId", "lessonPartId", "label", "notes", "pinned", "sessionIndex"]) if (b[k] !== undefined) data[k] = b[k];
  return NextResponse.json(await prisma.planEntry.update({ where: { id }, data }));
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await prisma.planEntry.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
