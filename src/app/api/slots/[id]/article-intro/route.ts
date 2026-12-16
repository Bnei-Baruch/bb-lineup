import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { adjustScriptToNext, nextContentSlot } from "@/lib/article-intro";

export const dynamic = "force-dynamic";

/** Adjusts the posted narrator script to the next lesson/article slot of the same day. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { script } = (await req.json().catch(() => ({}))) as { script?: string };
  const slot = await prisma.lineupSlot.findUnique({ where: { id }, select: { dayId: true, sortOrder: true, narratorScript: true } });
  if (!slot) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const next = await nextContentSlot(prisma, slot.dayId, slot.sortOrder);
  if (!next) return NextResponse.json({ error: "אין שיעור או מאמר אחרי הקריין הזה" }, { status: 404 });
  const text = adjustScriptToNext(script ?? slot.narratorScript ?? "{{ARTICLE_INTRO}}", next)
    ?? (next.slotType === "article_reading" ? adjustScriptToNext("{{ARTICLE_INTRO}}", next) : null);
  if (!text) return NextResponse.json({ error: "אין מה להתאים בטקסט הזה" }, { status: 404 });
  return NextResponse.json({ text });
}
