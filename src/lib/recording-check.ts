/**
 * Censorship and technical checks remembered on the recording itself (and the stretch of it that was
 * checked), so a lesson that comes back on another day shows as already checked. The weekly review's
 * per-day marks stay; these fill in where a day has none, or where a newer check exists.
 */
import { prisma } from "@/lib/prisma";
import { parseKmUid } from "@/lib/km-client";
import { timecodeToSeconds } from "@/lib/timecodes";

/** `toSec` of a recording played to its end. */
const TO_END = 1_000_000;
/** A recording cut shorter than this at its end counts as played to the end. */
const END_TOLERANCE_SEC = 60;
/** Timecodes may drift this much and still count as inside the checked stretch. */
const TOLERANCE_SEC = 2;

export type CheckKind = "censorship" | "technical";

export interface Recording {
  key: string;
  fromSec: number;
  toSec: number;
}

interface Timed {
  startTimecode?: string | null;
  endTimecode?: string | null;
}
export interface RecordedSlot extends Timed {
  lessonPart?: Timed | null;
  lesson?: (Timed & { id: string; kmPageLink: string | null; videoLink: string | null; videoDurationSec: number | null }) | null;
}

/** The recording a slot plays and which stretch of it; null without a lesson. */
export function slotRecording(slot: RecordedSlot): Recording | null {
  const lesson = slot.lesson;
  if (!lesson) return null;
  // copies of a lesson ("… חלק 1") are separate rows pointing at the same video, so key on the video
  const uid = lesson.kmPageLink ? parseKmUid(lesson.kmPageLink) : null;
  const key = uid ? `km:${uid}` : lesson.videoLink || `lesson:${lesson.id}`;
  const sources = [slot, slot.lessonPart, lesson];
  const pair = sources.find((x) => x?.startTimecode && x?.endTimecode);
  const inTC = pair ? pair.startTimecode : sources.find((x) => x?.startTimecode)?.startTimecode;
  const outTC = pair ? pair.endTimecode : sources.find((x) => x?.endTimecode)?.endTimecode;
  const fromSec = inTC ? timecodeToSeconds(inTC) : 0;
  const out = outTC ? timecodeToSeconds(outTC) : 0;
  const full = lesson.videoDurationSec;
  const toSec = out > fromSec && !(full && out >= full - END_TOLERANCE_SEC) ? out : TO_END;
  return { key, fromSec, toSec };
}

export interface Check {
  recording: string;
  kind: string;
  fromSec: number;
  toSec: number;
  status: string | null;
  checked: boolean | null;
  note: string | null;
  markedBy: string;
  markedAt: Date;
}

/** The checks that together cover the whole stretch, newest first; null if some of it was never checked. */
function covering(checks: Check[], rec: Recording, kind: CheckKind): Check[] | null {
  let open: [number, number][] = [[rec.fromSec, rec.toSec]];
  const used: Check[] = [];
  const mine = checks.filter((c) => c.recording === rec.key && c.kind === kind).sort((a, b) => b.markedAt.getTime() - a.markedAt.getTime());
  for (const c of mine) {
    if (!open.some(([a, b]) => Math.min(b, c.toSec) - Math.max(a, c.fromSec) > TOLERANCE_SEC)) continue;
    used.push(c);
    open = open
      .flatMap(([a, b]): [number, number][] => [[a, Math.min(b, c.fromSec)], [Math.max(a, c.toSec), b]])
      .filter(([a, b]) => b - a > TOLERANCE_SEC);
    if (!open.length) return used;
  }
  return null;
}

/** The mark that all of a part's recordings already have, or null when any stretch is unchecked. */
export function inheritedCheck(checks: Check[], recordings: Recording[], kind: CheckKind) {
  if (!recordings.length) return null;
  const found = recordings.map((r) => covering(checks, r, kind));
  if (found.some((f) => !f)) return null;
  const all = (found as Check[][]).flat();
  const latest = all.reduce((a, b) => (b.markedAt > a.markedAt ? b : a));
  // the least finished status wins
  const status = ["progress", "edited", "approved"].find((s) => all.some((c) => c.status === s)) ?? null;
  const note = Array.from(new Set(all.map((c) => c.note).filter(Boolean))).join(" · ") || null;
  return { status, checked: kind === "technical" ? true : null, note, markedBy: latest.markedBy, markedAt: latest.markedAt };
}

export async function loadChecks(recordings: Recording[]): Promise<Check[]> {
  if (!recordings.length) return [];
  return prisma.recordingCheck.findMany({ where: { recording: { in: Array.from(new Set(recordings.map((r) => r.key))) } } });
}

export async function saveChecks(
  recordings: Recording[],
  kind: CheckKind,
  data: { status: string | null; checked: boolean | null; note: string | null },
  markedBy: string,
  markedAt: Date,
): Promise<void> {
  for (const r of recordings) {
    const id = { recording: r.key, kind, fromSec: r.fromSec, toSec: r.toSec };
    await prisma.recordingCheck.upsert({
      where: { recording_kind_fromSec_toSec: id },
      create: { ...id, ...data, markedBy, markedAt },
      update: { ...data, markedBy, markedAt },
    });
  }
}

/** A reviewer cleared the mark: forget every check that overlaps what the part plays. */
export async function removeChecks(recordings: Recording[], kind: CheckKind): Promise<void> {
  for (const r of recordings) {
    await prisma.recordingCheck.deleteMany({ where: { recording: r.key, kind, fromSec: { lt: r.toSec }, toSec: { gt: r.fromSec } } });
  }
}
