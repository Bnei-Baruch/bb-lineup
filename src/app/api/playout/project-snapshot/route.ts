import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import type { PdClip } from "@/lib/media-check";

export const dynamic = "force-dynamic";

/**
 * POST — scripts/playdeck-watcher.mjs pushes the slim PlayDeck clip list here (every few
 * seconds while its WebSocket to PlayDeck is open). `updatedAt` doubles as the freshness
 * signal: the media check treats an old snapshot as "PlayDeck unavailable", never as OK.
 * (Mutating method → requires the x-api-token header, enforced in src/middleware.ts.)
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { clips?: unknown } | null;
  if (!body || !Array.isArray(body.clips)) {
    return NextResponse.json({ error: "clips[] required" }, { status: 400 });
  }
  const clips: PdClip[] = (body.clips as Record<string, unknown>[])
    .filter((c) => c && typeof c.name === "string")
    .map((c) => ({
      channel: String(c.channel ?? ""),
      block: String(c.block ?? ""),
      blockId: Number(c.blockId ?? 0),
      number: Number(c.number ?? 0),
      name: String(c.name),
      fileName: String(c.fileName ?? ""),
      durationSec: typeof c.durationSec === "number" ? c.durationSec : null,
      cutIn: typeof c.cutIn === "number" ? c.cutIn : null,
      cutOut: typeof c.cutOut === "number" ? c.cutOut : null,
      fileSize: typeof c.fileSize === "number" ? c.fileSize : null,
      canPlay: c.canPlay !== false,
    }));

  const json = JSON.stringify(clips);
  await prisma.playoutProjectSnapshot.upsert({
    where: { id: "current" },
    create: { id: "current", json },
    update: { json },
  });
  return NextResponse.json({ ok: true, clips: clips.length });
}
