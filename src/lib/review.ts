import { createHash } from "crypto";
import { prisma } from "@/lib/prisma";
import { slotWithLessonInclude } from "@/lib/slot-includes";
import { slotEffectiveDuration } from "@/lib/slot-duration";
import { fetchTemplates, templateLabel } from "@/lib/kli-client";
import { addSecondsToTime } from "@/lib/timecodes";
import { timeToSeconds } from "@/lib/day-budget";
import { formatDurationSec } from "@/lib/time";
import { DAY_NAMES, dayDate, parseWeekParam, toWeekStart } from "@/lib/dates";
import type { Prisma } from "@prisma/client";
import type { SlotWithLesson } from "@/types";
import {
  CENSORSHIP_STATUSES,
  CONTENT_STATUSES,
  type ChangeKind,
  type ReviewColumn,
  type ReviewKind,
  type ReviewMarkView,
  type ReviewPart1,
  type ReviewPart2,
  type WeekReview,
} from "@/types/review";

const DEFAULT_START = "02:40";
const DEFAULT_END = "05:20";
const HOST_TYPES = ["study_between_friends", "building_spiritual_society"];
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

// ─── Snapshot / change detection ─────────────────────────────────────────────

interface PartSnapshot {
  lessons: string[]; // lessonId|lessonPartId of the lesson-bearing slots
  label: string; // human readable description of the lesson (shown as "what it was before")
  media: string; // recording + links + timecodes
  times: string; // durations
}
interface DaySnapshot {
  parts: Record<string, PartSnapshot>;
}

function partSnapshot(slots: DaySlot[]): PartSnapshot {
  const lessonSlots = slots.filter((s) => s.lessonId || s.lessonPartId);
  const lessons = lessonSlots.map((s) => `${s.lessonId ?? ""}|${s.lessonPartId ?? ""}`);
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
  return { lessons, label, media, times };
}

function daySnapshot(slots: DaySlot[]): DaySnapshot {
  const parts: Record<string, PartSnapshot> = {};
  for (const [n, list] of Array.from(partitionSlots(slots))) parts[String(n)] = partSnapshot(list);
  return { parts };
}

function diffSnapshots(o: DaySnapshot, n: DaySnapshot): { kind: ChangeKind; part: number; previous: string | null }[] {
  const out: { kind: ChangeKind; part: number; previous: string | null }[] = [];
  const keys = Array.from(new Set([...Object.keys(o.parts), ...Object.keys(n.parts)]));
  for (const k of keys) {
    const op = o.parts[k];
    const np = n.parts[k];
    const had = !!op && op.lessons.length > 0;
    const has = !!np && np.lessons.length > 0;
    const part = Number(k);
    if (!had && has) out.push({ kind: "added", part, previous: null });
    else if (had && !has) out.push({ kind: "replaced", part, previous: op.label || null });
    else if (had && has) {
      if (op.lessons.join(",") !== np.lessons.join(",")) out.push({ kind: "replaced", part, previous: op.label || null });
      else if (op.media !== np.media) out.push({ kind: "media_updated", part, previous: null });
      else if (op.times !== np.times) out.push({ kind: "times_updated", part, previous: null });
    }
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
 * Compares a day's current review-relevant content with the last stored snapshot. A difference
 * records `LineupChange` rows (orange labels) and resets the day's content approval
 * ("השיעור השתנה, יש לבדוק שוב"). The first sight of a day only stores a baseline.
 * Called after slot writes and whenever a week is loaded, so a change is never missed.
 */
export async function syncDayReview(dayId: string): Promise<void> {
  const slots = await loadDaySlots(dayId);
  const snap = daySnapshot(slots);
  const json = JSON.stringify(snap);
  const fingerprint = createHash("sha1").update(json).digest("hex");
  const stored = await prisma.dayFingerprint.findUnique({ where: { dayId } });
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

  const changes = diffSnapshots(JSON.parse(stored.snapshot) as DaySnapshot, snap);
  if (changes.length === 0) return;
  await prisma.lineupChange.createMany({
    data: changes.map((c) => ({ dayId, kind: c.kind, part: c.part, previous: c.previous })),
  });
  // The whole-lesson content approval resets; censorship and technical checks reset only for the changed part(s).
  await prisma.reviewMark.updateMany({
    where: { dayId, kind: "content" },
    data: { status: null, stale: true, fingerprint }, // note/markedBy/markedAt are kept: shown as "previous notes"
  });
  await prisma.reviewMark.deleteMany({
    where: { dayId, kind: { in: ["censorship", "technical"] }, part: { in: Array.from(new Set(changes.map((c) => c.part))) } },
  });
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
      content: null,
      part1: null,
      part2: null,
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
    const partTitleOf = (list: DaySlot[] | undefined) => {
      const header = list?.find((s) => s.slotType === "part_header");
      return header?.partType ? templateLabel(templates, header.partType) : null;
    };

    // Part 1: article + recorded lesson + summary workshop
    let part1: ReviewPart1 | null = null;
    const p1 = parts.get(1);
    if (p1) {
      const art = p1.find((s) => s.slotType === "article_reading");
      const rec = p1.find((s) => s.slotType === "recorded_lesson");
      const lesson = rec?.lesson ?? art?.lesson ?? null;
      const artSrcId = srcIdOf(art?.studyMaterialLink);
      const page = (artSrcId ? articlePageById.get(artSrcId) : null) ?? (artSrcId ? null : art?.studyMaterialSource?.bookPage ?? art?.lesson?.articleSource?.bookPage) ?? null;
      // The article's date is the recording date of the lesson whose article this slot reads (matched by link).
      const artLink = art?.studyMaterialLink ?? null;
      const dateLesson = artLink
        ? [rec?.lesson, art?.lesson].find((l) => l && (l.articleSourceLink === artLink || l.kmPageLink === artLink)) ?? null
        : art?.lesson ?? rec?.lesson ?? null;
      // every recorded segment and every timed workshop of the part (a lesson can be split in two, each followed by a workshop)
      const recSecs1 = p1.filter((s) => s.slotType === "recorded_lesson").map((s) => slotDur(s)).filter((x) => x > 0);
      const workshopSecs = p1.filter((s) => s.slotType === "workshop" && (s.durationSec ?? 0) > 0).map((s) => s.durationSec as number);
      const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
      part1 = {
        title: partTitleOf(p1),
        articleName: art?.label ?? art?.studyMaterialSourceRef ?? art?.lesson?.articleSourceRef ?? null,
        articlePage: page ? `עמ' ${page}` : null,
        articleDate: fmtDate(dateLesson?.recordingDate),
        readingDur: dur(art ? slotDur(art) : null),
        recordedDur: dur(sum(recSecs1)),
        recordedCount: recSecs1.length,
        workshopDur: dur(sum(workshopSecs)),
        workshopCount: workshopSecs.length,
        links: {
          article: art?.studyMaterialLink ?? art?.lesson?.articleSourceLink ?? null,
          video: lesson?.videoLink ?? lesson?.kmPageLink ?? null,
          transcript: lesson?.transcriptionLink ?? null,
        },
        censorship: mark("censorship", 1),
        technical: mark("technical", 1),
      };
    }

    // Part 2: source + hosts + recorded lesson
    let part2: ReviewPart2 | null = null;
    let hostsPlusRecorded: number | null = null;
    const p2 = parts.get(2);
    if (p2) {
      const recs = p2.filter((s) => s.slotType === "recorded_lesson");
      const rec = recs[0];
      const hostSlots = p2.filter((s) => HOST_TYPES.includes(s.slotType));
      const lesson = rec?.lesson ?? null;
      const recSecs = recs.map((s) => slotDur(s)).filter((x) => x > 0);
      const recSec = recSecs.reduce((a, b) => a + b, 0);
      const hostSecs = hostSlots.map((s) => slotDur(s));
      hostsPlusRecorded = recSec + hostSecs.reduce((a, b) => a + b, 0);
      const sourceBits = [lesson?.sourceRef, fmtDate(lesson?.recordingDate)].filter(Boolean);
      part2 = {
        title: partTitleOf(p2),
        source: sourceBits.length ? sourceBits.join(" · ") : null,
        hostNames: hostSlots.find((s) => s.groupLeader)?.groupLeader ?? "",
        hostSlotIds: hostSlots.map((s) => s.id),
        hostTotal: dur(hostSecs.reduce((a, b) => a + b, 0)),
        recordedDur: dur(recSec),
        recordedCount: recSecs.length,
        links: { video: lesson?.videoLink ?? lesson?.kmPageLink ?? null, transcript: lesson?.transcriptionLink ?? null },
        censorship: mark("censorship", 2),
      };
    }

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
      content: mark("content"),
      part1,
      part2,
      hostsPlusRecordedDur: part2 ? dur(hostsPlusRecorded) : null,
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
  const part = kind === "content" ? 0 : (input.part ?? 1);
  if (kind === "censorship" && part !== 1 && part !== 2) throw new ReviewInputError("censorship part must be 1 or 2");
  if (kind === "technical" && part !== 1) throw new ReviewInputError("technical check exists for part 1 only");
  if (!["content", "censorship", "technical"].includes(kind)) throw new ReviewInputError("bad kind");

  await syncDayReview(dayId); // make sure the stored fingerprint reflects the lesson being marked
  const fp = await prisma.dayFingerprint.findUnique({ where: { dayId } });
  if (kind === "content" && input.status === "approved") {
    const open = await prisma.lineupChange.findMany({ where: { dayId, clearedAt: null }, select: { id: true } });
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

  if (!data) {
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
  if (kind === "content" && data.status === "approved") {
    await prisma.lineupChange.updateMany({ where: { dayId, clearedAt: null, id: { in: input.seenChangeIds ?? [] } }, data: { clearedAt: new Date() } });
  }
  return markView(row);
}

/** Saves the hosts' names on the part-2 host slots themselves, so the lineup shows them too. */
export async function writeHostNames(dayId: string, names: string): Promise<number> {
  const slots = await loadDaySlots(dayId);
  const p2 = partitionSlots(slots).get(2) ?? [];
  const hosts = p2.filter((s) => HOST_TYPES.includes(s.slotType));
  if (hosts.length === 0) throw new ReviewInputError("no host slot in part 2");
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
