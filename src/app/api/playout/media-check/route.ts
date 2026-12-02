import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { slotWithLessonInclude } from "@/lib/slot-includes";
import { todayInIsrael, isoToIsraelSec } from "@/lib/dates";
import {
  checkDayMedia, flattenShidur,
  type CheckSlot, type PdClip, type ShidurItem,
} from "@/lib/media-check";

export const dynamic = "force-dynamic";

const SHIDUR_URL = process.env.SHIDUR_PLAYLIST_URL || "https://shidur.kab.info/db/shidur/playlist";
const SHIDUR_TTL_MS = 30_000;
/** A PlayDeck snapshot older than this means the watcher/PlayDeck link is down. */
const SNAPSHOT_STALE_SEC = 60;

let shidurCache: { at: number; items: ShidurItem[] | null } | null = null;

/** Shidur playlists, cached 30s. null = fetch failed (source "unavailable", not "missing"). */
async function getShidur(): Promise<ShidurItem[] | null> {
  if (shidurCache && Date.now() - shidurCache.at < SHIDUR_TTL_MS) return shidurCache.items;
  let items: ShidurItem[] | null = null;
  try {
    const res = await fetch(SHIDUR_URL, { cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (res.ok) items = flattenShidur(await res.json());
  } catch { /* leave null */ }
  shidurCache = { at: Date.now(), items };
  return items;
}

/**
 * GET /api/playout/media-check?dayId=…
 * Compares the day's lineup slots (recorded lessons + songs) with the media ready in PlayDeck
 * and the shidur playlists. Only today and tomorrow are checked — other days return applicable:false.
 */
export async function GET(req: NextRequest) {
  const dayId = req.nextUrl.searchParams.get("dayId");
  if (!dayId) return NextResponse.json({ error: "dayId required" }, { status: 400 });

  const day = await prisma.lineupDay.findUnique({
    where: { id: dayId },
    include: {
      lineup: { select: { weekStart: true } },
      slots: { orderBy: { sortOrder: "asc" }, include: slotWithLessonInclude },
    },
  });
  if (!day) return NextResponse.json({ error: "day not found" }, { status: 404 });

  const dayDate = new Date(day.lineup.weekStart);
  dayDate.setUTCDate(dayDate.getUTCDate() + day.dayOfWeek);
  const dayStr = dayDate.toISOString().slice(0, 10);
  // Only today and tomorrow are checked: tomorrow's files are prepared ahead, so the team
  // can fix a gap before the day starts. Anything else is not meaningful to compare yet.
  const daysAhead = Math.round((dayDate.getTime() - todayInIsrael().getTime()) / 86_400_000);
  if (daysAhead !== 0 && daysAhead !== 1) {
    return NextResponse.json({ applicable: false, date: dayStr });
  }
  const when = daysAhead === 0 ? "today" : "tomorrow";

  // Once today's session has finished broadcasting its media has been cleared / is no longer
  // relevant, so a "missing" verdict would only be noise. Same 10-min grace after the nominal
  // end as the playout matching (src/app/api/playout/current). Each session of a day has its
  // own window. (Windows that wrap past midnight are left checked.)
  if (when === "today" && day.broadcastStartTime && day.broadcastEndTime) {
    const toSec = (hhmm: string) => {
      const [h, m, s] = hhmm.split(":").map(Number);
      return (h || 0) * 3600 + (m || 0) * 60 + (s || 0);
    };
    const startSec = toSec(day.broadcastStartTime);
    const endSec = toSec(day.broadcastEndTime);
    const nowSec = isoToIsraelSec(new Date().toISOString());
    if (endSec > startSec && nowSec > endSec + 10 * 60) {
      return NextResponse.json({ applicable: false, date: dayStr, reason: "ended" });
    }
  }

  const [snapshot, shidur] = await Promise.all([
    prisma.playoutProjectSnapshot.findUnique({ where: { id: "current" } }),
    getShidur(),
  ]);

  const snapshotAgeSec = snapshot ? Math.round((Date.now() - snapshot.updatedAt.getTime()) / 1000) : null;
  const playdeckLive = snapshot != null && snapshotAgeSec! <= SNAPSHOT_STALE_SEC;
  const clips: PdClip[] | null = playdeckLive ? (JSON.parse(snapshot!.json) as PdClip[]) : null;

  const result = checkDayMedia(day.slots as unknown as CheckSlot[], clips, shidur);

  return NextResponse.json({
    applicable: true,
    when,
    date: dayStr,
    overall: result.overall,
    sources: {
      playdeck: snapshot == null ? "none" : playdeckLive ? "live" : "stale",
      playdeckAgeSec: snapshotAgeSec,
      shidur: shidur == null ? "unavailable" : "live",
    },
    slots: result.slots,
    extras: result.extras,
  });
}
