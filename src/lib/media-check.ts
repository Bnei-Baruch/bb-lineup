/**
 * Pre-lesson media check: compares the day's lineup slots against the media that is actually
 * ready for playout, so the production team can see a mismatch BEFORE the lesson starts.
 *
 * Two sources:
 *  - PlayDeck — the clip list pushed by scripts/playdeck-watcher.mjs (see PdClip).
 *  - Shidur playlists — https://shidur.kab.info/db/shidur/playlist (named 01–16 / date-keyed).
 *
 * A lesson slot (recorded_lesson / conversations_on_way with a lesson attached) is ready if
 * EITHER source has it. Song slots are checked against PlayDeck only (by media-code number).
 *
 * Pure functions only — no I/O — so the logic can be exercised against saved fixtures.
 */
import { LESSON_SLOT_TYPES, SlotWithLesson } from "@/types";
import { slotEffectiveDuration } from "@/lib/slot-duration";
import { timecodeToSeconds } from "@/lib/timecodes";
import { parseKmUid } from "@/lib/km-client";
import { songCode } from "@/lib/song";

// ─── Inputs ──────────────────────────────────────────────────────────────────

/** One clip in PlayDeck, slimmed down by the watcher. */
export interface PdClip {
  channel: string;
  block: string;
  blockId: number;
  number: number;
  name: string;
  fileName: string;
  durationSec: number | null;
  /** In/out marks set in PlayDeck, seconds into the file; null/absent = no marks (older snapshots lack them). */
  cutIn?: number | null;
  cutOut?: number | null;
  fileSize: number | null;
  canPlay: boolean;
}

/** One item of a shidur playlist, flattened with the playlist's key. */
export interface ShidurItem {
  playlist: string;
  uid: string | null;
  unitId: string | null;
  fileName: string;
  durationSec: number | null;
}

/** The subset of a slot the check needs (compatible with SlotWithLesson / the API JSON). */
export interface CheckSlot {
  id: string;
  slotType: string;
  label: string | null;
  mediaCode: string | null;
  /** Songs only: old content text, read when the code is empty. */
  narratorScript?: string | null;
  startTimecode?: string | null;
  endTimecode?: string | null;
  lesson: {
    kmPageLink: string | null;
    recordingDate: string | Date | null;
    sourceRef: string | null;
    startTimecode?: string | null;
    endTimecode?: string | null;
  } | null;
}

// ─── Outputs ─────────────────────────────────────────────────────────────────

export type PlaydeckState = "found" | "missing" | "date_mismatch" | "duration_mismatch" | "marks_mismatch" | "file_problem" | "ambiguous";
export type ShidurState = "found" | "not_found" | "unavailable";
export type SlotCheckState =
  | "ok"
  | "missing"
  | "duration_mismatch"
  | "marks_mismatch"  // length fits but PlayDeck's in/out marks differ from the lineup's cut
  | "file_problem"
  | "ambiguous"
  | "date_mismatch"   // lesson: a file fits, but the date in its name looks mistyped (warn)
  | "name_mismatch"   // song: number matches but the name does not (warn)
  | "no_media_code"   // song without a media code — cannot be verified (warn)
  | "unknown";        // no source available to check against

export interface SlotCheck {
  slotId: string;
  kind: "lesson" | "song";
  state: SlotCheckState;
  /** Human-readable detail (Hebrew) for the badge tooltip. */
  detail: string;
  playdeck: { state: PlaydeckState | "unavailable"; clip?: PdClip; clipSec?: number | null };
  shidur: { state: ShidurState; playlist?: string; fileName?: string };
  expectedSec?: number;
}

export type OverallState = "ok" | "warn" | "problem" | "unknown";

export interface MediaCheckResult {
  overall: OverallState;
  slots: SlotCheck[];
  /** Clips in a PlayDeck block that held a matched lesson but match no lineup slot (info only). */
  extras: PdClip[];
}

export interface SourceAvailability {
  playdeck: boolean;
  shidur: boolean;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9֐-׿]/g, "");

/** ±max(30s, 2%) — real-world diff for a matching file was 19s on a 66-minute lesson. */
function durationTolerance(expectedSec: number): number {
  return Math.max(30, expectedSec * 0.02);
}

function dateOf(d: string | Date | null | undefined): string | null {
  if (!d) return null;
  const s = typeof d === "string" ? d : d.toISOString();
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

export function isCheckedSlotType(slotType: string): "lesson" | "song" | null {
  if ((LESSON_SLOT_TYPES as string[]).includes(slotType)) return "lesson";
  if (slotType === "song") return "song";
  return null;
}

/** "01:06:05" | "39:27" | "00:29" → seconds. */
export function parseClockDuration(s: string | null | undefined): number | null {
  if (!s) return null;
  const parts = s.split(":").map(Number);
  if (parts.some((n) => Number.isNaN(n))) return null;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

/**
 * Length that will actually play. `duration` is the FULL file (e.g. 10300s for a whole lesson),
 * while `inpoint`/`outpoint` (ms, arrays) cut the part that is aired (56:28 of it) — and the
 * lineup's expected length is that cut, so compare against the cut when there is one.
 */
function playedSeconds(it: Record<string, unknown>): number | null {
  const ins = it.inpoint, outs = it.outpoint;
  if (Array.isArray(ins) && Array.isArray(outs) && ins.length > 0 && ins.length === outs.length) {
    const ms = outs.reduce<number>((sum, o, i) => sum + (Number(o) - Number(ins[i])), 0);
    if (Number.isFinite(ms) && ms > 0) return ms / 1000;
  }
  const dur = Number(it.duration);
  return Number.isFinite(dur) && dur > 0 ? dur : null;
}

/** Flatten the shidur payload (`{ "<playlist>": { playlist: [...] } }`) into items. */
export function flattenShidur(data: unknown): ShidurItem[] {
  const out: ShidurItem[] = [];
  if (!data || typeof data !== "object") return out;
  for (const [name, pl] of Object.entries(data as Record<string, { playlist?: unknown }>)) {
    if (!pl || !Array.isArray(pl.playlist)) continue;
    for (const it of pl.playlist as Record<string, unknown>[]) {
      const collection = (it.collection ?? {}) as Record<string, unknown>;
      out.push({
        playlist: name,
        uid: typeof it.uid === "string" ? it.uid : null,
        unitId: typeof collection.unitId === "string" ? collection.unitId : null,
        fileName: String(it.file_name ?? it.file_path ?? ""),
        durationSec: playedSeconds(it),
      });
    }
  }
  return out;
}

// ─── Lesson matching ─────────────────────────────────────────────────────────

/** ±2s on each in/out mark — PlayDeck stores them as seconds, the lineup as H:MM:SS. */
const MARK_TOLERANCE_SEC = 2;

/** The cut the lineup expects (seconds into the recording), or null when the whole file plays.
 *  Same precedence as slotEffectiveDuration: the slot's own timecodes win over the lesson's. */
function expectedCut(slot: CheckSlot): { inSec: number; outSec: number } | null {
  const hasSlotTC = slot.startTimecode && slot.endTimecode;
  const inTC = hasSlotTC ? slot.startTimecode : slot.lesson?.startTimecode;
  const outTC = hasSlotTC ? slot.endTimecode : slot.lesson?.endTimecode;
  if (!inTC || !outTC) return null;
  const inSec = timecodeToSeconds(inTC);
  const outSec = timecodeToSeconds(outTC);
  return outSec > inSec ? { inSec, outSec } : null;
}

/** Do PlayDeck's marks match the expected cut? A clip with no marks can't be compared (it may be a
 *  pre-cut file whose length already matched), so it passes. */
function marksMatch(clip: PdClip, cut: { inSec: number; outSec: number }): boolean {
  if (clip.cutIn == null || clip.cutOut == null) return true;
  return Math.abs(clip.cutIn - cut.inSec) <= MARK_TOLERANCE_SEC && Math.abs(clip.cutOut - cut.outSec) <= MARK_TOLERANCE_SEC;
}

/** Dates written in a clip's name or file name, e.g. "SIHOT_2026-06-19_…" → ["2026-06-19"]. */
function clipDates(c: PdClip): string[] {
  return Array.from(new Set(`${c.name} ${c.fileName}`.match(/\d{4}-\d{2}-\d{2}/g) ?? []));
}

/** Same day of the month, but either the month or the year differs: 2026-06-19 vs 2026-12-19.
 *  A different DAY is deliberately not accepted: consecutive lessons of a series are days apart and
 *  about the same length, so that would point at the wrong lesson's file. */
function looksLikeDateTypo(a: string, b: string): boolean {
  const [ya, ma, da] = a.split("-");
  const [yb, mb, db] = b.split("-");
  return da === db && (ya !== yb) !== (ma !== mb);
}

/** No file carries the lesson's date. Look for the one playable clip whose date is a likely typo of
 *  it and whose length and marks fit. Reported as a warning, never as ok: someone has to confirm. */
function findMistypedDate(
  slot: CheckSlot,
  date: string,
  expectedSec: number,
  clips: PdClip[],
  dayDates: Set<string>,
): PdClip | null {
  if (expectedSec <= 0) return null; // the length is the only other evidence
  const cut = expectedCut(slot);
  const hits = clips.filter((c) => {
    const dates = clipDates(c);
    return (
      dates.some((d) => looksLikeDateTypo(d, date)) &&
      !dates.some((d) => dayDates.has(d)) && // that file belongs to another lesson of the day
      c.canPlay && c.fileSize !== 0 &&
      c.durationSec != null && Math.abs(c.durationSec - expectedSec) <= durationTolerance(expectedSec) &&
      (!cut || marksMatch(c, cut))
    );
  });
  return hits.length === 1 ? hits[0] : null;
}

function checkLessonInPlaydeck(
  slot: CheckSlot,
  expectedSec: number,
  clips: PdClip[],
  dayDates: Set<string>,
): SlotCheck["playdeck"] {
  const date = dateOf(slot.lesson?.recordingDate);
  const code = slot.mediaCode ? norm(slot.mediaCode) : "";
  const candidates = clips.filter((c) => {
    const hay = norm(`${c.name} ${c.fileName}`);
    return (date != null && `${c.name} ${c.fileName}`.includes(date)) || (code.length >= 3 && hay.includes(code));
  });
  if (candidates.length === 0) {
    const typo = date ? findMistypedDate(slot, date, expectedSec, clips, dayDates) : null;
    return typo ? { state: "date_mismatch", clip: typo, clipSec: typo.durationSec } : { state: "missing" };
  }

  const inTolerance =
    expectedSec > 0
      ? candidates.filter((c) => c.durationSec != null && Math.abs(c.durationSec - expectedSec) <= durationTolerance(expectedSec))
      : candidates;

  if (inTolerance.length === 0) {
    const closest = [...candidates].sort(
      (a, b) => Math.abs((a.durationSec ?? 0) - expectedSec) - Math.abs((b.durationSec ?? 0) - expectedSec),
    )[0];
    return { state: "duration_mismatch", clip: closest, clipSec: closest.durationSec };
  }
  if (inTolerance.length > 1) {
    // Several files share the date and length — if exactly one is playable prefer it, else ambiguous.
    const playable = inTolerance.filter((c) => c.canPlay && c.fileSize !== 0);
    if (playable.length !== 1) return { state: "ambiguous", clip: inTolerance[0], clipSec: inTolerance[0].durationSec };
    const cut = expectedCut(slot);
    if (cut && !marksMatch(playable[0], cut)) return { state: "marks_mismatch", clip: playable[0], clipSec: playable[0].durationSec };
    return { state: "found", clip: playable[0], clipSec: playable[0].durationSec };
  }
  const clip = inTolerance[0];
  if (!clip.canPlay || clip.fileSize === 0) return { state: "file_problem", clip, clipSec: clip.durationSec };
  const cut = expectedCut(slot);
  if (cut && !marksMatch(clip, cut)) return { state: "marks_mismatch", clip, clipSec: clip.durationSec };
  return { state: "found", clip, clipSec: clip.durationSec };
}

function checkLessonInShidur(
  slot: CheckSlot,
  expectedSec: number,
  items: ShidurItem[] | null,
): SlotCheck["shidur"] {
  if (items == null) return { state: "unavailable" };
  const kmUid = slot.lesson?.kmPageLink ? parseKmUid(slot.lesson.kmPageLink) : null;
  if (kmUid) {
    const byUid = items.find((i) => i.uid === kmUid || i.unitId === kmUid);
    if (byUid) return { state: "found", playlist: byUid.playlist, fileName: byUid.fileName };
  }
  // Fallback: recording date in the file name + matching length.
  const date = dateOf(slot.lesson?.recordingDate);
  if (date) {
    const byDate = items.find(
      (i) =>
        i.fileName.includes(date) &&
        (expectedSec <= 0 || (i.durationSec != null && Math.abs(i.durationSec - expectedSec) <= durationTolerance(expectedSec))),
    );
    if (byDate) return { state: "found", playlist: byDate.playlist, fileName: byDate.fileName };
  }
  return { state: "not_found" };
}

function fmt(sec: number | null | undefined): string {
  if (sec == null) return "?";
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = String(m).padStart(2, "0");
  const rr = String(r).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${rr}` : `${m}:${rr}`;
}

// ─── Song matching ───────────────────────────────────────────────────────────

/** "217 - All my bones" → { num: 217, rest: "allmybones" } */
function parseMediaCode(mc: string): { num: number; rest: string } | null {
  const m = mc.match(/^\s*(\d+)\s*[-_–\s]*(.*)$/);
  if (!m) return null;
  return { num: parseInt(m[1], 10), rest: norm(m[2]) };
}

function clipNumber(c: PdClip): number | null {
  const m = c.name.match(/^(\d+)/);
  return m ? parseInt(m[1], 10) : null;
}

/** Share of the lineup's song name that may be misspelled in PlayDeck (the number already matches). */
const SONG_NAME_SLACK = 0.3;

/** Fewest letter edits that turn `needle` into some stretch of `hay` (extra words around it are free). */
function substringDistance(needle: string, hay: string): number {
  let row = new Array<number>(hay.length + 1).fill(0);
  for (let i = 1; i <= needle.length; i++) {
    const next = [i];
    for (let j = 1; j <= hay.length; j++) {
      next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (needle[i - 1] === hay[j - 1] ? 0 : 1)));
    }
    row = next;
  }
  return Math.min(...row);
}

function checkSong(slot: CheckSlot, clips: PdClip[] | null): SlotCheck {
  const base = { slotId: slot.id, kind: "song" as const, shidur: { state: "unavailable" as ShidurState } };
  const mc = songCode(slot);
  if (!mc) {
    return { ...base, state: "no_media_code", detail: "קוד מדיה חסר — לא ניתן לאמת את השיר", playdeck: { state: "unavailable" } };
  }
  if (clips == null) {
    return { ...base, state: "unknown", detail: "אין חיבור ל-PlayDeck", playdeck: { state: "unavailable" } };
  }
  const parsed = parseMediaCode(mc);
  if (!parsed) {
    return { ...base, state: "no_media_code", detail: `קוד מדיה לא מזוהה: ${mc}`, playdeck: { state: "unavailable" } };
  }
  const byNumber = clips.filter((c) => clipNumber(c) === parsed.num);
  if (byNumber.length === 0) {
    return { ...base, state: "missing", detail: `השיר ${mc} לא נמצא ב-PlayDeck`, playdeck: { state: "missing" } };
  }
  const nameOk = (c: PdClip) => {
    const name = norm(c.name.replace(/^\d+/, "").replace(/\.[a-z0-9]+$/i, ""));
    return (
      parsed.rest === "" ||
      parsed.rest.includes(name) ||
      substringDistance(parsed.rest, name) <= Math.floor(parsed.rest.length * SONG_NAME_SLACK)
    );
  };
  const exact = byNumber.find(nameOk);
  if (exact) {
    if (!exact.canPlay || exact.fileSize === 0) {
      return { ...base, state: "file_problem", detail: `קובץ השיר ${exact.name} לא תקין ב-PlayDeck`, playdeck: { state: "file_problem", clip: exact } };
    }
    return { ...base, state: "ok", detail: exact.name, playdeck: { state: "found", clip: exact } };
  }
  return {
    ...base,
    state: "name_mismatch",
    detail: `המספר תואם אך השם שונה: בלינאפ "${mc}", ב-PlayDeck "${byNumber[0].name}"`,
    playdeck: { state: "found", clip: byNumber[0] },
  };
}

// ─── Entry point ─────────────────────────────────────────────────────────────

/**
 * @param clips  PlayDeck clips, or null when PlayDeck is not available (no/stale snapshot).
 * @param shidur Shidur playlist items, or null when the fetch failed.
 */
export function checkDayMedia(
  slots: CheckSlot[],
  clips: PdClip[] | null,
  shidur: ShidurItem[] | null,
): MediaCheckResult {
  const avail: SourceAvailability = { playdeck: clips != null, shidur: shidur != null };
  const results: SlotCheck[] = [];
  const matchedClips = new Set<PdClip>();
  const lessonBlocks = new Set<string>();
  const dayDates = new Set(slots.map((s) => dateOf(s.lesson?.recordingDate)).filter((d): d is string => d != null));

  for (const slot of slots) {
    const kind = isCheckedSlotType(slot.slotType);
    if (!kind) continue;

    if (kind === "song") {
      const r = checkSong(slot, clips);
      if (r.playdeck.clip && (r.state === "ok" || r.state === "name_mismatch")) matchedClips.add(r.playdeck.clip);
      results.push(r);
      continue;
    }

    if (!slot.lesson) continue; // no lesson scheduled yet — nothing to verify
    const expectedSec = slotEffectiveDuration(slot as unknown as SlotWithLesson);
    const playdeck = clips ? checkLessonInPlaydeck(slot, expectedSec, clips, dayDates) : { state: "unavailable" as const };
    const shidurRes = checkLessonInShidur(slot, expectedSec, shidur);
    if (playdeck.clip && (playdeck.state === "found" || playdeck.state === "date_mismatch")) {
      matchedClips.add(playdeck.clip);
      lessonBlocks.add(`${playdeck.clip.channel}/${playdeck.clip.blockId}`);
    }

    let state: SlotCheckState;
    let detail: string;
    const where: string[] = [];
    if (playdeck.state === "found" && playdeck.clip) where.push(`PlayDeck: ${playdeck.clip.block} #${playdeck.clip.number}`);
    if (shidurRes.state === "found") where.push(`שידור: פלייליסט ${shidurRes.playlist}`);

    if (playdeck.state === "found" || shidurRes.state === "found") {
      state = "ok";
      // Only say where it WAS found: with "ready if either source has it", a note about the other
      // source being empty next to a green ✓ just reads as a contradiction.
      detail = where.join(" · ");
    } else if (playdeck.state === "date_mismatch" && playdeck.clip) {
      state = "date_mismatch";
      detail = `נמצא קובץ באורך מתאים, אך התאריך בשם שונה: בלינאפ ${dateOf(slot.lesson.recordingDate)}, ב-PlayDeck "${playdeck.clip.name}"`;
    } else if (!avail.playdeck && !avail.shidur) {
      state = "unknown";
      detail = "אין חיבור ל-PlayDeck ולפלייליסטים";
    } else if (!avail.playdeck) {
      // Either source can make a lesson ready, so with PlayDeck unreachable we can't call it missing.
      state = "unknown";
      detail = "אין חיבור ל-PlayDeck — לא נמצא בפלייליסטים, לא ניתן לאמת";
    } else if (!avail.shidur) {
      state = "unknown";
      detail = `אין גישה לפלייליסטים — ב-PlayDeck: ${
        playdeck.state === "duration_mismatch" ? "אורך שונה"
          : playdeck.state === "marks_mismatch" ? "סימוני in/out שונים"
          : playdeck.state === "file_problem" ? "קובץ לא תקין"
          : playdeck.state === "ambiguous" ? "כמה קבצים מתאימים"
          : "לא נמצא"
      }`;
    } else if (playdeck.state === "duration_mismatch") {
      state = "duration_mismatch";
      detail = `אורך שונה: בלינאפ ${fmt(expectedSec)}, ב-PlayDeck ${fmt(playdeck.clipSec)} (${playdeck.clip?.name})`;
    } else if (playdeck.state === "marks_mismatch") {
      const cut = expectedCut(slot);
      state = "marks_mismatch";
      detail = `סימוני in/out שונים: בלינאפ ${fmt(cut?.inSec)}–${fmt(cut?.outSec)}, ב-PlayDeck ${fmt(playdeck.clip?.cutIn)}–${fmt(playdeck.clip?.cutOut)} (${playdeck.clip?.name})`;
    } else if (playdeck.state === "file_problem") {
      state = "file_problem";
      detail = `הקובץ ב-PlayDeck לא תקין: ${playdeck.clip?.name}`;
    } else if (playdeck.state === "ambiguous") {
      state = "ambiguous";
      detail = `כמה קבצים מתאימים ב-PlayDeck (${playdeck.clip?.name}…)`;
    } else {
      state = "missing";
      const d = dateOf(slot.lesson.recordingDate);
      detail = `לא נמצא קובץ לשיעור${d ? ` (הוקלט ${d})` : ""}${slot.lesson.sourceRef ? ` — ${slot.lesson.sourceRef}` : ""}`;
    }

    results.push({ slotId: slot.id, kind, state, detail, playdeck, shidur: shidurRes, expectedSec });
  }

  const extras = clips
    ? clips.filter((c) => !matchedClips.has(c) && lessonBlocks.has(`${c.channel}/${c.blockId}`))
    : [];

  return { overall: summarize(results, avail), slots: results, extras };
}

export function summarize(results: SlotCheck[], avail: SourceAvailability): OverallState {
  if (!avail.playdeck && !avail.shidur) return "unknown";
  const problem = new Set<SlotCheckState>(["missing", "duration_mismatch", "marks_mismatch", "file_problem", "ambiguous"]);
  if (results.some((r) => problem.has(r.state))) return "problem";
  if (results.some((r) => r.state === "unknown")) return "unknown";
  if (results.some((r) => r.state === "date_mismatch" || r.state === "name_mismatch" || r.state === "no_media_code")) return "warn";
  return "ok";
}
