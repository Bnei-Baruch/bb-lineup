import { createHash } from "crypto";
import { prisma } from "@/lib/prisma";
import { slotWithLessonInclude } from "@/lib/slot-includes";
import { slotEffectiveDuration } from "@/lib/slot-duration";
import { queueReviewMail, itemKey, type MailItem } from "@/lib/review-mail";
import { inheritedCheck, loadChecks, removeChecks, saveChecks, slotRecording, type CheckKind, type Recording } from "@/lib/recording-check";
import { fetchTemplates, templateLabel } from "@/lib/kli-client";
import { addSecondsToTime, timecodeToSeconds } from "@/lib/timecodes";
import { timeToSeconds } from "@/lib/day-budget";
import { formatDurationSec } from "@/lib/time";
import { DAY_NAMES, dayDate, parseWeekParam, toWeekStart } from "@/lib/dates";
import type { Prisma } from "@prisma/client";
import { isMainSlot, LESSON_SLOT_TYPES, type SlotWithLesson } from "@/types";
import {
  CENSORSHIP_STATUSES,
  CONTENT_STATUSES,
  type ChangeKind,
  type ReviewColumn,
  type ReviewKind,
  type ReviewMarkView,
  type ReviewPart1,
  type ReviewPartN,
  type ReviewSegment,
  type WeekReview,
} from "@/types/review";

const DEFAULT_START = "02:40";
const DEFAULT_END = "05:20";
const HOST_TYPES = ["study_between_friends", "building_spiritual_society"];
/** Slot types that play a recording. */
const RECORDED_TYPES: string[] = LESSON_SLOT_TYPES;
/** Opening/closing/music filler: a part 3+ holding nothing else was not really added. */
const FILLER_TYPES = ["part_header", "narrator_announcement", "narrator_read", "lesson_preparation", "transition", "acapella", "song", "slide_melodies", "closing"];
/** A recording cut shorter than this at its end still counts as the whole lesson. */
const FULL_TOLERANCE_SEC = 60;
/** Slot types that make up a part's lesson content; narrator/transition/song slots never count as a lesson change. */
const CONTENT_TYPES = ["article_reading", "recorded_lesson", ...HOST_TYPES];

// ─── Splitting a day's slots into its parts ──────────────────────────────────

type DaySlot = Prisma.LineupSlotGetPayload<{ include: typeof slotWithLessonInclude }>;

/** Slots grouped by part number (from the `part_header` dividers). Slots before the first header are pre-content. */
function partitionSlots(slots: DaySlot[]): Map<number, DaySlot[]> {
  const parts = new Map<number, DaySlot[]>();
  let current: number | null = null;
  for (const s of slots) {
    if (s.slotType === "part_header") {
      current = s.partNumber ?? (current ?? 0) + 1;
      if (!parts.has(current)) parts.set(current, []);
      parts.get(current)!.push(s);
    } else if (current !== null) {
      parts.get(current)!.push(s);
    }
  }
  return parts;
}

/** The parts that are reviewed, in order: 1, 2, and any later part that holds more than filler. */
function reviewParts(parts: Map<number, DaySlot[]>): number[] {
  return Array.from(parts.keys())
    .filter((n) => n === 1 || n === 2 || parts.get(n)!.some((s) => s.lessonId || !FILLER_TYPES.includes(s.slotType)))
    .sort((x, y) => x - y);
}

function fmtDate(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  const x = new Date(d);
  return `${String(x.getUTCDate()).padStart(2, "0")}.${String(x.getUTCMonth() + 1).padStart(2, "0")}.${x.getUTCFullYear()}`;
}

function dur(sec: number | null | undefined): string | null {
  return sec && sec > 0 ? formatDurationSec(sec) : null;
}

function slotDur(slot: DaySlot): number {
  if (slot.parentSlotId) return 0;
  return slotEffectiveDuration(slot as unknown as SlotWithLesson);
}

/** Which part of the recording a slot plays — null when it plays the whole lesson. */
function usedSegment(slot: DaySlot): ReviewSegment | null {
  const sources = [slot, slot.lessonPart, slot.lesson];
  const pair = sources.find((x) => x?.startTimecode && x?.endTimecode);
  const inTC = pair ? pair.startTimecode : sources.find((x) => x?.startTimecode)?.startTimecode;
  const outTC = pair ? pair.endTimecode : sources.find((x) => x?.endTimecode)?.endTimecode;
  const from = inTC ? timecodeToSeconds(inTC) : 0;
  const to = outTC ? timecodeToSeconds(outTC) : null;
  const full = slot.lesson?.videoDurationSec ?? null;

  // Part number: the library split (LessonPart), or a "… חלק N" suffix on the lesson / slot name.
  const suffix = (s: string | null | undefined) => s?.match(/חלק\s*(\d+)\s*$/)?.[1];
  const number = slot.lessonPart?.partNumber ?? suffix(slot.lesson?.sourceRef) ?? suffix(slot.label);

  const cut = from > 0 || (to !== null && (full === null || to < full - FULL_TOLERANCE_SEC));
  if (!number && !cut) return null;
  const end = to ?? full;
  return {
    label: number ? `חלק ${number}` : null,
    range: (inTC || outTC) && end ? `${formatDurationSec(from)}–${formatDurationSec(end)}` : null,
  };
}

function usedSegments(slots: DaySlot[]): ReviewSegment[] {
  return slots.map(usedSegment).filter((x): x is ReviewSegment => x !== null);
}

/** The lesson's page on KabbalaMedia; `videoLink` is often the video file itself (it downloads), so it is last. */
function videoPage(slot: DaySlot | undefined, lesson: DaySlot["lesson"]): string | null {
  return slot?.recordedLessonLink || lesson?.kmPageLink || lesson?.videoLink || null;
}

// ─── Snapshot / change detection ─────────────────────────────────────────────

interface PartSnapshot {
  lessons: string[]; // lessonId|lessonPartId of the lesson-bearing slots
  label: string; // human readable description of the lesson (shown as "what it was before")
  media: string; // recording + links + timecodes
  times: string; // durations
  items?: MailItem[]; // every lesson and article, as named in the mail (absent in old snapshots)
}
interface DaySnapshot {
  parts: Record<string, PartSnapshot>;
  /** what a part held before something was taken out of it, until a change is mailed (checked days only) */
  was?: Record<string, MailItem[]>;
  /** a reset has removed marks from this day, so it counts as checked even with none left */
  checked?: boolean;
}

function partSnapshot(slots: DaySlot[]): PartSnapshot {
  const lessonSlots = slots.filter((s) => s.lessonId || s.lessonPartId);
  const lessons = lessonSlots.map((s) => `${s.lessonId ?? ""}|${s.lessonPart?.partNumber ?? ""}`);
  const rec = slots.find((s) => s.slotType === "recorded_lesson") ?? lessonSlots[0];
  const art = slots.find((s) => s.slotType === "article_reading");
  const label =
    Array.from(new Set([art?.label ?? art?.studyMaterialSourceRef ?? art?.lesson?.articleSourceRef, rec?.lesson?.sourceRef].filter(Boolean))).join(" · ") ||
    slots.find((s) => HOST_TYPES.includes(s.slotType))?.label ||
    "";
  const contentSlots = slots.filter((s) => s.lessonId || s.lessonPartId || CONTENT_TYPES.includes(s.slotType));
  const media = contentSlots
    .map((s) =>
      [
        s.slotType, s.studyMaterialLink, s.recordedLessonLink, s.startTimecode, s.endTimecode,
        s.lesson?.videoLink, s.lesson?.transcriptionLink, s.lesson?.startTimecode, s.lesson?.endTimecode, s.lessonPart?.startTimecode, s.lessonPart?.endTimecode,
      ].join("~"),
    )
    .join("|");
  const times = contentSlots.map((s) => slotDur(s)).join(",");
  return { lessons, label, media, times, items: partItems(slots) };
}

/** Every lesson and article of a part, once each, in slot order. */
function partItems(slots: DaySlot[]): MailItem[] {
  const items: MailItem[] = [];
  for (const s of slots) {
    const isArticle = s.slotType === "article_reading";
    if (isArticle) {
      const name = s.label ?? s.studyMaterialSourceRef ?? s.lesson?.articleSourceRef ?? s.studyMaterialLink;
      const id = s.studyMaterialLink?.match(/\/sources\/([\w-]+)/)?.[1] ?? s.studyMaterialLink ?? name;
      if (name && id) items.push({ kind: "article", id, name, date: null, lib: null });
    }
    // an article slot's linked lesson is listed too, unless the part already plays it
    if (s.lessonId && !(isArticle && slots.some((o) => o !== s && o.lessonId === s.lessonId && o.slotType !== "article_reading"))) {
      items.push({ kind: "lesson", id: s.lessonId, name: s.lesson?.sourceRef ?? "שיעור ללא שם", date: fmtDate(s.lesson?.recordingDate), lib: s.lessonPart?.partNumber ?? null });
    }
  }
  return Array.from(new Map(items.map((i) => [itemKey(i), i])).values());
}

/** A part as it stood in a stored snapshot; old snapshots only have a label. */
function storedItems(p: PartSnapshot | undefined): MailItem[] {
  if (!p) return [];
  return p.items ?? (p.label ? [{ kind: "lesson", id: "", name: p.label, date: null, lib: null }] : []);
}

/** Carries `was` and `checked` from the stored snapshot to the new one. */
function carryMailState(before: DaySnapshot, snap: DaySnapshot, changed: Set<number>, checked: boolean, hadMarks: boolean): void {
  const was: Record<string, MailItem[]> = {};
  for (const k of Array.from(new Set([...Object.keys(before.parts), ...Object.keys(before.was ?? {})]))) {
    if (changed.has(Number(k))) continue; // used by this change's mail
    const op = before.parts[k];
    const np = snap.parts[k];
    const now = new Set((np?.items ?? []).map(itemKey));
    const kept = before.was?.[k];
    if (kept) {
      if (!kept.every((i) => now.has(itemKey(i)))) was[k] = kept;
    } else if (checked && op) {
      const removed = op.items ? op.items.some((i) => !now.has(itemKey(i))) : (np?.lessons.length ?? 0) < op.lessons.length;
      if (removed) was[k] = storedItems(op);
    }
  }
  if (Object.keys(was).length) snap.was = was;
  if (before.checked || (changed.size > 0 && hadMarks)) snap.checked = true;
}

function daySnapshot(slots: DaySlot[]): DaySnapshot {
  const parts: Record<string, PartSnapshot> = {};
  for (const [n, list] of Array.from(partitionSlots(slots))) parts[String(n)] = partSnapshot(list);
  return { parts };
}

/** A change is a lesson, library part or article the part didn't have before; times, ranges and links aren't. */
function diffSnapshots(o: DaySnapshot, n: DaySnapshot) {
  const out: { kind: ChangeKind; part: number; previous: string | null }[] = [];
  const arts = (p?: PartSnapshot) => Array.from((p?.media ?? "").matchAll(/article_reading~[^~]*\/sources\/([\w-]+)/g), (m) => m[1]);
  const isNum = (x: string) => /^\d+$/.test(x);
  for (const [k, np] of Object.entries(n.parts)) {
    const op = o.parts[k];
    const had = (op?.lessons ?? []).map((x) => x.split("|"));
    const newLesson = np.lessons.some((x) => {
      const [id, num] = x.split("|");
      const same = had.filter((h) => h[0] === id);
      return !same.length || (isNum(num) && same.every((h) => isNum(h[1]) && h[1] !== num));
    });
    const old = arts(op);
    if (newLesson || (old.length > 0 && arts(np).some((a) => !old.includes(a))))
      out.push({ kind: had.length ? "replaced" : "added", part: Number(k), previous: op?.label || null });
  }
  return out;
}

async function loadDaySlots(dayId: string): Promise<DaySlot[]> {
  const slots = await prisma.lineupSlot.findMany({
    where: { dayId },
    orderBy: { sortOrder: "asc" },
    include: slotWithLessonInclude,
  });
  return slots;
}

/**
 * Content approval is per part. An approval from when it was one per day (part 0) is copied to each of the day's
 * parts, and open changes of a part that is no longer reviewed are closed, since nobody could approve them.
 */
async function tidyDayReview(dayId: string, parts: number[]): Promise<void> {
  if (parts.length === 0) return;
  const old = await prisma.reviewMark.findUnique({ where: { dayId_kind_part: { dayId, kind: "content", part: 0 } } });
  if (old) {
    const { status, checked, note, markedBy, markedAt, fingerprint, stale } = old;
    await prisma.$transaction([
      ...parts.map((part) =>
        prisma.reviewMark.upsert({
          where: { dayId_kind_part: { dayId, kind: "content", part } },
          create: { dayId, kind: "content", part, status, checked, note, markedBy, markedAt, fingerprint, stale },
          update: {}, // already copied by an overlapping call
        }),
      ),
      prisma.reviewMark.deleteMany({ where: { dayId, kind: "content", part: 0 } }),
    ]);
  }
  const orphans = { dayId, clearedAt: null, part: { notIn: parts } };
  if (await prisma.lineupChange.findFirst({ where: orphans, select: { id: true } })) {
    await prisma.lineupChange.updateMany({ where: orphans, data: { clearedAt: new Date() } });
  }
}

/**
 * Compares a day's current review-relevant content with the last stored snapshot. A difference
 * records `LineupChange` rows (orange labels) and resets the marks of the changed part(s)
 * ("השיעור השתנה, יש לבדוק שוב"). The first sight of a day only stores a baseline.
 * Called after slot writes and whenever a week is loaded, so a change is never missed.
 */
export async function syncDayReview(dayId: string): Promise<void> {
  const slots = await loadDaySlots(dayId);
  await tidyDayReview(dayId, reviewParts(partitionSlots(slots)));
  const snap = daySnapshot(slots);
  const stored = await prisma.dayFingerprint.findUnique({ where: { dayId } });
  const before = stored ? (JSON.parse(stored.snapshot) as DaySnapshot) : null;
  const changes = before ? diffSnapshots(before, snap) : [];
  const hadMarks = before ? (await prisma.reviewMark.count({ where: { dayId } })) > 0 : false;
  const checked = hadMarks || !!before?.checked;
  if (before) carryMailState(before, snap, new Set(changes.map((c) => c.part)), checked, hadMarks);

  const json = JSON.stringify(snap);
  const fingerprint = createHash("sha1").update(json).digest("hex");
  if (stored?.fingerprint === fingerprint) return;

  // Claim the transition first so overlapping calls (slot save + page loads) record each change once:
  // only the call whose conditional update actually matches the old fingerprint goes on.
  if (stored) {
    const claimed = await prisma.dayFingerprint.updateMany({
      where: { dayId, fingerprint: stored.fingerprint },
      data: { fingerprint, snapshot: json },
    });
    if (claimed.count === 0) return;
  } else {
    try {
      await prisma.dayFingerprint.create({ data: { dayId, fingerprint, snapshot: json } });
    } catch {
      return; // another call stored the baseline first
    }
    return;
  }

  if (!before || changes.length === 0) return;
  await prisma.lineupChange.createMany({
    data: changes.map((c) => ({ dayId, kind: c.kind, part: c.part, previous: c.previous })),
  });
  // Only the changed part(s) reset; the other parts of the day keep their marks.
  const changedParts = Array.from(new Set(changes.map((c) => c.part)));
  await prisma.reviewMark.updateMany({
    where: { dayId, kind: "content", part: { in: changedParts } },
    data: { status: null, stale: true, fingerprint }, // note/markedBy/markedAt are kept: shown as "previous notes"
  });
  await prisma.reviewMark.deleteMany({
    where: { dayId, kind: { in: ["censorship", "technical"] }, part: { in: changedParts } },
  });
  try {
    const queued = changes.map((c) => ({
      part: c.part,
      previous: JSON.stringify(before.was?.[c.part] ?? storedItems(before.parts[c.part])),
      current: JSON.stringify(snap.parts[c.part]?.items ?? []),
    }));
    await queueReviewMail(dayId, queued, checked);
  } catch (e) {
    console.error("[review-mail] queue failed", dayId, e); // never breaks saving a lineup
  }
}

/** Never throws — used from write routes where review bookkeeping must not fail the request. */
export async function syncDayReviewSafe(...dayIds: (string | null | undefined)[]): Promise<void> {
  for (const id of Array.from(new Set(dayIds.filter(Boolean) as string[]))) {
    try {
      await syncDayReview(id);
    } catch (e) {
      console.error("[review] syncDayReview failed", id, e);
    }
  }
}

/** Sync every day of a lineup (used by multi-day writes and week loads). */
export async function syncLineupReview(lineupId: string): Promise<void> {
  const days = await prisma.lineupDay.findMany({ where: { lineupId }, select: { id: true } });
  await syncDayReviewSafe(...days.map((d) => d.id));
}

/** The recordings a part plays. Empty when one of them has no lesson, so no earlier check can cover the part. */
function partRecordings(list: DaySlot[] | undefined): Recording[] {
  const found = (list ?? []).filter((s) => RECORDED_TYPES.includes(s.slotType)).map(slotRecording);
  return found.every(Boolean) ? (found as Recording[]) : [];
}

/** One time: copy the censorship / technical marks that already exist onto their recordings. */
export async function backfillRecordingChecks(): Promise<void> {
  if (await prisma.recordingCheck.findFirst({ where: { kind: "backfill" } })) return;
  const marks = await prisma.reviewMark.findMany({ where: { kind: { in: ["censorship", "technical"] } }, orderBy: { markedAt: "asc" } });
  for (const m of marks) {
    const recordings = partRecordings(partitionSlots(await loadDaySlots(m.dayId)).get(m.part));
    await saveChecks(recordings, m.kind as CheckKind, { status: m.status, checked: m.checked, note: m.note }, m.markedBy, m.markedAt);
  }
  await prisma.recordingCheck.create({ data: { recording: "-", kind: "backfill", fromSec: 0, toSec: 0, markedBy: "system" } });
}

// ─── Loading a week for the review table ─────────────────────────────────────

function markView(m: { status: string | null; checked: boolean | null; note: string | null; markedBy: string; markedAt: Date; stale: boolean } | undefined): ReviewMarkView | null {
  if (!m) return null;
  return { status: m.status, checked: m.checked, note: m.note, markedBy: m.markedBy, markedAt: m.markedAt.toISOString(), stale: m.stale };
}

const COLUMN_DEFS: { dayOfWeek: number; sessionIndex: number; title: string }[] = [
  ...DAY_NAMES.slice(0, 6).map((title, dayOfWeek) => ({ dayOfWeek, sessionIndex: 0, title })),
  { dayOfWeek: 6, sessionIndex: 0, title: "שבת בוקר" },
  { dayOfWeek: 6, sessionIndex: 1, title: "שבת צהריים" },
];

export async function loadWeekReview(weekStartParamStr: string): Promise<WeekReview> {
  const weekStart = toWeekStart(parseWeekParam(weekStartParamStr));
  const lineup = await prisma.lineup.findUnique({ where: { weekStart }, select: { id: true } });
  if (lineup) await syncLineupReview(lineup.id);

  const days = lineup
    ? await prisma.lineupDay.findMany({
        where: { lineupId: lineup.id },
        include: { slots: { orderBy: { sortOrder: "asc" }, include: slotWithLessonInclude } },
      })
    : [];
  const dayIds = days.map((d) => d.id);
  const [marks, changes, templates] = await Promise.all([
    dayIds.length ? prisma.reviewMark.findMany({ where: { dayId: { in: dayIds } } }) : [],
    dayIds.length ? prisma.lineupChange.findMany({ where: { dayId: { in: dayIds }, clearedAt: null }, orderBy: { createdAt: "asc" } }) : [],
    fetchTemplates().catch(() => []),
  ]);

  // The article shown is the one in the slot (its link/label), which can differ from the linked lesson's own
  // article — so resolve its page from the slot's link, the same way the lineup week page does.
  const srcIdOf = (link: string | null | undefined) => link?.match(/\/sources\/([A-Za-z0-9_-]+)/)?.[1] ?? null;
  const articleSrcIds = Array.from(new Set(days.flatMap((d) => d.slots.filter((x) => x.slotType === "article_reading").map((x) => srcIdOf(x.studyMaterialLink)).filter(Boolean) as string[])));
  const articleSources = articleSrcIds.length ? await prisma.articleSource.findMany({ where: { id: { in: articleSrcIds } }, select: { id: true, bookPage: true } }) : [];
  const articlePageById = new Map(articleSources.map((a) => [a.id, a.bookPage]));
  const checks = await loadChecks(days.flatMap((d) => d.slots.map(slotRecording).filter((r): r is Recording => r !== null)));

  const columns: ReviewColumn[] = COLUMN_DEFS.map((def) => {
    const day = days.find((d) => d.dayOfWeek === def.dayOfWeek && d.sessionIndex === def.sessionIndex);
    const date = fmtDate(dayDate(weekStart, def.dayOfWeek))!;
    const base: ReviewColumn = {
      key: `${def.dayOfWeek}-${def.sessionIndex}`,
      dayId: day?.id ?? null,
      dayOfWeek: def.dayOfWeek,
      sessionIndex: def.sessionIndex,
      title: def.title,
      date,
      prepared: false,
      approvals: [],
      part1: null,
      otherParts: [],
      hostsPlusRecordedDur: null,
      endTime: null,
      overSec: null,
      changes: [],
    };
    if (!day || day.slots.length === 0) return base;

    const slots: DaySlot[] = day.slots;
    const parts = partitionSlots(slots);
    const dayMarks = marks.filter((m) => m.dayId === day.id);
    const mark = (kind: ReviewKind, part = 0) => markView(dayMarks.find((m) => m.kind === kind && m.part === part));
    // censorship / technical: the day's own mark, unless the recording has a newer check (or the day has none)
    const checkMark = (kind: CheckKind, part: number): ReviewMarkView | null => {
      const own = dayMarks.find((m) => m.kind === kind && m.part === part);
      const earlier = inheritedCheck(checks, partRecordings(parts.get(part)), kind);
      if (earlier && (!own || earlier.markedAt > own.markedAt)) return { ...markView({ ...earlier, stale: false })!, inherited: true };
      return markView(own);
    };
    const partTitleOf = (list: DaySlot[] | undefined) => {
      const header = list?.find((s) => s.slotType === "part_header");
      return header?.partType ? templateLabel(templates, header.partType) : null;
    };

    // Part 1: article + recorded lesson + hosts (a one-part session, e.g. Saturday afternoon) + summary workshop
    let part1: ReviewPart1 | null = null;
    const p1 = parts.get(1);
    if (p1) {
      const art = p1.find((s) => s.slotType === "article_reading");
      const rec = p1.find((s) => RECORDED_TYPES.includes(s.slotType));
      const lesson = rec?.lesson ?? art?.lesson ?? null;
      const artSrcId = srcIdOf(art?.studyMaterialLink);
      const page = (artSrcId ? articlePageById.get(artSrcId) : null) ?? (artSrcId ? null : art?.studyMaterialSource?.bookPage ?? art?.lesson?.articleSource?.bookPage) ?? null;
      // The article's date is the recording date of the lesson whose article this slot reads (matched by link).
      const artLink = art?.studyMaterialLink ?? null;
      const dateLesson = artLink
        ? [rec?.lesson, art?.lesson].find((l) => l && (l.articleSourceLink === artLink || l.kmPageLink === artLink)) ?? null
        : art?.lesson ?? rec?.lesson ?? null;
      // every recorded segment and every timed workshop of the part (a lesson can be split in two, each followed by a workshop)
      const recs1 = p1.filter((s) => RECORDED_TYPES.includes(s.slotType));
      const recSecs1 = recs1.map((s) => slotDur(s)).filter((x) => x > 0);
      const hosts1 = p1.filter((s) => HOST_TYPES.includes(s.slotType));
      const workshopSecs = p1.filter((s) => s.slotType === "workshop" && (s.durationSec ?? 0) > 0).map((s) => s.durationSec as number);
      const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
      part1 = {
        title: partTitleOf(p1),
        articleName: art?.label ?? art?.studyMaterialSourceRef ?? art?.lesson?.articleSourceRef ?? null,
        articlePage: page ? `עמ' ${page}` : null,
        articleDate: fmtDate(dateLesson?.recordingDate),
        readingDur: dur(art ? slotDur(art) : null),
        hostNames: hosts1.find((s) => s.groupLeader)?.groupLeader ?? "",
        hostSlotIds: hosts1.map((s) => s.id),
        hostTotal: dur(sum(hosts1.map((s) => slotDur(s)))),
        recordedDur: dur(sum(recSecs1)),
        recordedCount: recSecs1.length,
        segments: usedSegments(recs1),
        workshopDur: dur(sum(workshopSecs)),
        workshopCount: workshopSecs.length,
        links: {
          article: art?.studyMaterialLink ?? art?.lesson?.articleSourceLink ?? null,
          video: videoPage(rec ?? art, lesson),
          transcript: lesson?.transcriptionLink ?? null,
        },
        censorship: checkMark("censorship", 1),
        technical: checkMark("technical", 1),
      };
    }

    // Parts 2 and up: source + hosts + recorded lesson
    let hostsPlusRecorded: number | null = null;
    const otherParts: ReviewPartN[] = reviewParts(parts)
      .filter((n) => n >= 2)
      .map((n) => {
        const list = parts.get(n)!;
        const recs = list.filter((s) => RECORDED_TYPES.includes(s.slotType));
        const hostSlots = list.filter((s) => HOST_TYPES.includes(s.slotType));
        const lesson = recs[0]?.lesson ?? null;
        const recSecs = recs.map((s) => slotDur(s)).filter((x) => x > 0);
        const recSec = recSecs.reduce((a, b) => a + b, 0);
        const hostSecs = hostSlots.map((s) => slotDur(s));
        const hostSec = hostSecs.reduce((a, b) => a + b, 0);
        if (n === 2) hostsPlusRecorded = recSec + hostSec;
        // every recording's source; a part without any recording is described by its content slots' names
        const sources = recs.map((s) => [s.lesson?.sourceRef ?? s.label, fmtDate(s.lesson?.recordingDate)].filter(Boolean).join(" · "));
        const named = sources.some(Boolean) ? sources : list.filter((s) => isMainSlot(s.slotType)).map((s) => s.label);
        return {
          part: n,
          title: partTitleOf(list),
          source: Array.from(new Set(named.filter(Boolean))).join("\n") || null,
          hostNames: hostSlots.find((s) => s.groupLeader)?.groupLeader ?? "",
          hostSlotIds: hostSlots.map((s) => s.id),
          hostTotal: dur(hostSec),
          recordedDur: dur(recSec),
          recordedCount: recSecs.length,
          segments: usedSegments(recs),
          links: { video: videoPage(recs[0], lesson), transcript: lesson?.transcriptionLink ?? null },
          censorship: checkMark("censorship", n),
        };
      });

    // End time vs target (same arithmetic as DayTimeSummary)
    const startTime = day.broadcastStartTime ?? DEFAULT_START;
    const endTime = day.broadcastEndTime ?? DEFAULT_END;
    const from = Math.min(day.contentStartIndex ?? 0, slots.length);
    const cutoff = Math.min(day.contentCutoffIndex ?? slots.length, slots.length);
    const pre = slots.slice(0, from).reduce((a, s) => a + slotDur(s), 0);
    const total = slots.slice(from, cutoff).reduce((a, s) => a + slotDur(s), 0);
    let window = timeToSeconds(endTime) - timeToSeconds(startTime);
    if (window < 0) window += 24 * 3600;

    return {
      ...base,
      prepared: true,
      approvals: reviewParts(parts).map((n) => ({ part: n, mark: mark("content", n) })),
      part1,
      otherParts,
      hostsPlusRecordedDur: dur(hostsPlusRecorded),
      endTime: addSecondsToTime(startTime, pre + total),
      overSec: total - (window - pre),
      changes: changes
        .filter((c) => c.dayId === day.id)
        .map((c) => ({ id: c.id, kind: c.kind as ChangeKind, part: c.part, previous: c.previous, createdAt: c.createdAt.toISOString() })),
    };
  });

  const ref = days.find((d) => d.dayOfWeek < 6 && d.broadcastEndTime) ?? null;
  const end = dayDate(weekStart, 6);
  return {
    weekStart: weekStart.toISOString().slice(0, 10),
    rangeLabel: `${fmtDate(weekStart)}–${fmtDate(end)}`,
    startTime: ref?.broadcastStartTime ?? DEFAULT_START,
    targetEnd: ref?.broadcastEndTime ?? DEFAULT_END,
    columns,
    hasOpenChanges: columns.some((c) => c.changes.length > 0),
  };
}

// ─── Writing marks ───────────────────────────────────────────────────────────

export interface MarkInput {
  dayId: string;
  kind: ReviewKind;
  part?: number;
  /** "toggle" (button click: same value again clears) or "set" (explicit value / note edit) */
  action?: "toggle" | "set";
  status?: string | null;
  checked?: boolean | null;
  note?: string | null;
  markedBy: string;
  /** content approval only: ids of the open change labels the reviewer was looking at */
  seenChangeIds?: string[];
}

export class ReviewInputError extends Error {}
/** The lesson changed since the reviewer loaded the page — they must reload and look again. */
export class ReviewStaleError extends Error {}

export async function writeMark(input: MarkInput): Promise<ReviewMarkView | null> {
  const { dayId, kind, markedBy } = input;
  if (!dayId || !markedBy.trim()) throw new ReviewInputError("dayId and markedBy required");
  // A page opened before approvals were per part sends none: it must reload, not approve the whole day.
  if (kind === "content" && input.part === undefined) throw new ReviewStaleError("הדף התעדכן — יש לרענן ולסמן שוב");
  const part = input.part ?? 1;
  if (!(Number.isInteger(part) && part >= 1)) throw new ReviewInputError("bad part");
  if (kind === "technical" && part !== 1) throw new ReviewInputError("technical check exists for part 1 only");
  if (!["content", "censorship", "technical"].includes(kind)) throw new ReviewInputError("bad kind");

  await syncDayReview(dayId); // make sure the stored fingerprint reflects the lesson being marked
  const fp = await prisma.dayFingerprint.findUnique({ where: { dayId } });
  if (kind === "content" && input.status === "approved") {
    const open = await prisma.lineupChange.findMany({ where: { dayId, part, clearedAt: null }, select: { id: true } });
    const seen = new Set(input.seenChangeIds ?? []);
    if (open.some((c) => !seen.has(c.id))) throw new ReviewStaleError("השיעור השתנה מאז שהדף נטען — יש לרענן ולבדוק שוב");
  }
  const where = { dayId_kind_part: { dayId, kind, part } };
  const existing = await prisma.reviewMark.findUnique({ where });
  const note = input.note?.trim() ? input.note.trim() : null;

  let data: { status: string | null; checked: boolean | null; note: string | null } | null;

  if (kind === "content") {
    let status = input.status ?? null;
    if (status !== null && !(CONTENT_STATUSES as readonly string[]).includes(status)) throw new ReviewInputError("bad status");
    if (input.action === "toggle" && existing?.status === status) status = null;
    data = status ? { status, checked: null, note: status === "rejected" ? note ?? (input.action === "toggle" ? existing?.note ?? null : null) : null } : null;
  } else if (kind === "censorship") {
    const status = input.status ?? null;
    if (status !== null && !(CENSORSHIP_STATUSES as readonly string[]).includes(status)) throw new ReviewInputError("bad status");
    data = status ? { status, checked: null, note: null } : null;
  } else {
    const checked = input.checked === true;
    data = checked ? { status: null, checked: true, note } : null;
  }

  const recordings = kind === "content" ? [] : partRecordings(partitionSlots(await loadDaySlots(dayId)).get(part));

  if (!data) {
    if (kind !== "content") await removeChecks(recordings, kind);
    // A stale content row carries the "lesson changed, check again" message: only a new approval/rejection replaces it.
    if (existing?.stale && kind === "content") return markView(existing);
    if (existing) await prisma.reviewMark.delete({ where });
    return null;
  }

  const row = await prisma.reviewMark.upsert({
    where,
    create: { dayId, kind, part, ...data, markedBy, fingerprint: fp?.fingerprint ?? null },
    update: { ...data, markedBy, markedAt: new Date(), fingerprint: fp?.fingerprint ?? null, stale: false },
  });
  if (kind !== "content") await saveChecks(recordings, kind, data, markedBy, row.markedAt);
  if (kind === "content" && data.status === "approved") {
    await prisma.lineupChange.updateMany({ where: { dayId, part, clearedAt: null, id: { in: input.seenChangeIds ?? [] } }, data: { clearedAt: new Date() } });
  }
  return markView(row);
}

/** Saves the hosts' names on that part's host slots themselves, so the lineup shows them too. */
export async function writeHostNames(dayId: string, names: string, part = 2): Promise<number> {
  const slots = await loadDaySlots(dayId);
  const list = partitionSlots(slots).get(part) ?? [];
  const hosts = list.filter((s) => HOST_TYPES.includes(s.slotType));
  if (hosts.length === 0) throw new ReviewInputError(`no host slot in part ${part}`);
  const value = names.trim() || null;
  await prisma.lineupSlot.updateMany({ where: { id: { in: hosts.map((h) => h.id) } }, data: { groupLeader: value } });
  return hosts.length;
}

/** Open (not yet re-approved) lesson changes in a lineup, per day-of-week — for the orange marker in the lineup itself. */
export async function openChangesByDay(lineupId: string): Promise<Record<number, string[]>> {
  await syncLineupReview(lineupId);
  const changes = await prisma.lineupChange.findMany({
    where: { clearedAt: null, day: { lineupId } },
    include: { day: { select: { dayOfWeek: true } } },
  });
  const out: Record<number, string[]> = {};
  for (const c of changes) (out[c.day.dayOfWeek] ??= []).push(c.kind);
  return out;
}
