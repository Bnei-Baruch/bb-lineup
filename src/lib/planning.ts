import { PrismaClient } from "@prisma/client";
import { addDays, isoDay, todayInIsrael, toWeekStart } from "@/lib/dates";
import { computeDayTotalSec, timeToSeconds } from "@/lib/day-budget";
import { timecodeToSeconds } from "@/lib/timecodes";
import { isMainSlot, SLOT_TYPE_LABELS, SlotType, TemplateItemV2 } from "@/types";
import { holidayCatalogue, holidayKeysFrom } from "@/lib/km-tags";

// Read-only projection of future days: what the regular program (rule-set day templates +
// running series) would put on each day, overlaid with special events. Never writes and never
// creates Lineup rows. Real lineups always win over projection for the days they cover.
//
// Which series feeds a slot: SeriesWindow rows (explicit periods) win; a series without windows
// is "always on" if continuous, or "on" if it fed a real lineup in the last RECENT_DAYS if pickable.
// Pickable lessons are auto-picked deterministically (explicit date first, then best fit), and a
// pickable series with an empty approved pool is never planned.

const FULLY_CONSUMED_EPSILON_SEC = 15;
const MAX_HORIZON_DAYS = 400;
const ENDING_SOON_DAYS = 28;
const RECENT_DAYS = 14;
const DAY_MS = 86400000;

/** Event title -> the normalised holiday key shared with KM holiday tags (see HOLIDAY_TAG_KEYS in km-tags.ts). */
const HOLIDAY_KEY_RES: [string, RegExp][] = [
  ["pesach", /פסח|pesach|passover/i],
  ["sukkot", /סוכות|שמחת תורה|שמיני עצרת|sukkot|simchat/i],
  ["purim", /פורים|purim/i],
  ["hanukkah", /חנוכה|hanukk|chanuk/i],
  ["rosh-hashana", /ראש השנה|rosh hashan/i],
  ["yom-kippur", /יום כיפור|yom kippur/i],
  ["shavuot", /שבועות|shavuot/i],
  ["tu-bishvat", /ט"ו בשבט|tu b.?shvat/i],
  ["tu-beav", /ט"ו באב|tu b.?av/i],
  ["lag-baomer", /ל"ג בעומר|lag ba/i],
];
export function holidayKeysOfTitle(...titles: (string | null | undefined)[]): string[] {
  const t = titles.filter(Boolean).join(" ").replace(/[״“”]/g, '"');
  return HOLIDAY_KEY_RES.filter(([, re]) => re.test(t)).map(([k]) => k);
}

export interface MainPart {
  slotType: string;
  label: string;
  seriesId?: string | null;
  seriesName?: string | null;
  color?: string | null;
  lessonId?: string | null;
  lessonPartId?: string | null;
  durationSec?: number | null;
  /** true when derived from templates/series rather than a real lineup slot */
  projected: boolean;
  /** true when the lesson was chosen by the planner (not pinned by a person) */
  auto?: boolean;
  /** the PlanEntry that pinned this lesson (so it can be un-pinned) */
  entryId?: string | null;
  /** clock times "HH:MM" on the broadcast day (start + durations of everything before it) */
  startTime?: string | null;
  endTime?: string | null;
  /** the lesson's recording date, YYYY-MM-DD */
  lessonDate?: string | null;
  /** pinned from holiday material (PlanEntry kind "holiday") */
  holiday?: boolean;
  /** links the content team uses to check the lesson */
  links?: { transcript: string | null; video: string | null };
}

function clock(sec: number): string {
  const t = ((Math.round(sec) % 86400) + 86400) % 86400;
  return `${String(Math.floor(t / 3600)).padStart(2, "0")}:${String(Math.floor((t % 3600) / 60)).padStart(2, "0")}`;
}

function safeStartSec(t: string | null | undefined): number | null {
  return t && /^\d{1,2}:\d{2}/.test(t) ? timeToSeconds(t) : null;
}

/** Same rule as slotEffectiveDuration (src/lib/slot-duration.ts), on raw rows. */
function realSlotSec(sl: {
  slotType: string; durationSec: number | null; startTimecode: string | null; endTimecode: string | null;
  lesson: { startTimecode: string | null; endTimecode: string | null; videoDurationSec: number | null } | null;
}): number {
  if (sl.slotType === "part_header") return 0;
  if ((sl.slotType === "recorded_lesson" || sl.slotType === "conversations_on_way") && sl.lesson) {
    const own = sl.startTimecode && sl.endTimecode;
    const inTC = own ? sl.startTimecode : sl.lesson.startTimecode;
    const outTC = own ? sl.endTimecode : sl.lesson.endTimecode;
    if (inTC && outTC) {
      const d = timecodeToSeconds(outTC) - timecodeToSeconds(inTC);
      if (d > 0) return d;
    }
    return sl.lesson.videoDurationSec ?? 0;
  }
  return sl.durationSec ?? 0;
}

export interface PlanEventOut {
  id: string;
  titleHe: string | null;
  titleEn: string | null;
  date: string;
  endDate: string | null;
  startTime: string | null;
  endTime: string | null;
  allDay: boolean;
  isHoliday: boolean;
  regularMode: string;
  continueSeriesIds: string[] | null;
  source: string;
  studyLink: string | null;
}

export interface PlanEntryOut {
  id: string;
  kind: string;
  seriesId: string | null;
  lessonId: string | null;
  label: string | null;
  notes: string | null;
  pinned: boolean;
  sessionIndex: number;
}

export interface SessionPlan {
  sessionIndex: number;
  label: string | null;
  parts: MainPart[];
}

/** What apply-week needs to turn a projected day into a real lineup day. */
export interface ApplySession {
  sessionIndex: number;
  ruleSetId: string;
  name: string;
  /** template item index -> planned pickable lesson, passed as apply-day `resolutions` */
  resolutions: Record<number, { lessonId: string; lessonPartId: string | null; startSec?: number; endSec?: number }>;
  /** template item index -> the series that actually fills it (a replacement window), for apply-day */
  seriesOverrides: Record<number, string>;
  /** template item indexes whose series is inactive / blocked that day */
  skipItemIndexes: number[];
  /** human-readable reason per skipped item, e.g. "אגרות: אין שיעורים מאושרים (48 ממתינים)" */
  skipNotes: string[];
}

export interface DayPlan {
  date: string;
  dow: number;
  weekStart: string;
  source: "lineup" | "projected" | "none";
  /** run: regular program applies; skip: paused for a special day; partial: only some series continue */
  regular: "run" | "skip" | "partial";
  events: PlanEventOut[];
  entries: PlanEntryOut[];
  sessions: SessionPlan[];
  /** present on projected days only */
  applySessions?: ApplySession[];
  /** holiday keys (pesach, purim, …) of this day's regular=skip events: what KM holiday tags are matched against */
  holidayKeys: string[];
  /** e.g. every remaining lesson of a series is longer than the day's free time */
  warnings: string[];
}

export interface SeriesWindowOut {
  id: string;
  startDate: string;
  endDate: string | null;
}

export interface SeriesSummary {
  id: string;
  name: string;
  color: string | null;
  mode: string;
  /** units (parts or whole lessons) still to air / still in the approved pool */
  remaining: number;
  total: number;
  /** lessons waiting for approval (informational: unapproved lessons are planned too) */
  pending: number;
  /** ISO date a continuous series is projected to run out */
  projectedEnd: string | null;
  endingSoon: boolean;
  /** continuous series whose remaining lessons have no order numbers or dates: "next" is a guess */
  orderUnknown: boolean;
  /** appears in at least one rule-set template */
  inTemplate: boolean;
  /** active today per windows / recent use */
  active: boolean;
  /** inTemplate && active && has lessons left */
  running: boolean;
  windows: SeriesWindowOut[];
}

export interface PlanResult {
  from: string;
  to: string;
  days: DayPlan[];
  series: SeriesSummary[];
}

interface RuleSetRow {
  id: string;
  name: string;
  isDefault: number | boolean;
  dayTemplate: string;
  daysOfWeek: string | null;
  broadcastStartTime: string;
  broadcastEndTime: string | null;
  targetDurationSec: number | null;
}

interface RItem {
  /** index in the stored template array — the index apply-day uses for resolutions */
  idx: number;
  it: TemplateItemV2;
}

interface Unit {
  lessonId: string;
  partId: string | null;
  label: string;
  sortKey: number;
  tieBreak: string;
  remainingSec: number;
  atomic: boolean;
  /** the range to play, in seconds into the file (resume point of a partly aired lesson) */
  fromSec: number;
  toSec: number;
}

interface PoolEntry {
  lessonId: string;
  partId: string | null;
  label: string;
  totalSec: number;
  /** article reading time, only on the first part of a lesson (0 once an earlier part was used) */
  articleSec: number;
  videoSec: number;
  assignedDate: number | null;
  /** holiday keys from the lesson's KM tags: planned only inside that holiday's window */
  holidays: string[];
}

function parseTemplate(raw: string): { items: RItem[]; start: number | null; cutoff: number | null } {
  try {
    const p = JSON.parse(raw);
    const arr: { kind?: string }[] = Array.isArray(p) ? p : p?.slots ?? [];
    const items: RItem[] = [];
    arr.forEach((it, idx) => {
      if (it.kind === "fixed" || it.kind === "dynamic") items.push({ idx, it: it as TemplateItemV2 });
    });
    return { items, start: Array.isArray(p) ? null : p?.contentStartIndex ?? null, cutoff: Array.isArray(p) ? null : p?.contentCutoffIndex ?? null };
  } catch {
    return { items: [], start: null, cutoff: null };
  }
}

function parseDays(raw: string | null): number[] | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw);
    return Array.isArray(p) ? p.filter((n) => Number.isInteger(n)) : null;
  } catch {
    return null;
  }
}

function lessonLabel(l: { sourceRef: string | null }, series: string | null): string {
  return l.sourceRef?.trim() || series || "שיעור";
}

export async function buildPlan(prisma: PrismaClient, from: Date, to: Date): Promise<PlanResult> {
  const today = todayInIsrael();
  const horizonEnd = addDays(today, MAX_HORIZON_DAYS);
  const rangeEnd = to > horizonEnd ? horizonEnd : to;
  // Series cursors are always walked to the horizon so projected end dates are right in any view.
  const walkEnd = horizonEnd;
  const start = from < today ? from : today;

  const [seriesRows, ruleRows, components, events, entries, lineups, windowRows, recentSlots] = await Promise.all([
    prisma.series.findMany({ orderBy: { sortOrder: "asc" } }),
    prisma.$queryRaw<RuleSetRow[]>`SELECT id, name, isDefault, dayTemplate, daysOfWeek, broadcastStartTime, broadcastEndTime, targetDurationSec FROM "LineupRuleSet" ORDER BY broadcastStartTime ASC, name ASC`,
    prisma.lineupComponent.findMany({ select: { id: true, slotType: true, name: true, defaultLabel: true, defaultDurationSec: true } }),
    prisma.calendarEvent.findMany({
      where: {
        isPrivate: false,
        date: { lte: walkEnd },
        OR: [{ endDate: null, date: { gte: start } }, { endDate: { gte: start } }],
      },
      orderBy: [{ date: "asc" }, { startTime: "asc" }],
    }),
    prisma.planEntry.findMany({ where: { date: { gte: start, lte: walkEnd } }, orderBy: { createdAt: "asc" } }),
    prisma.lineup.findMany({
      where: { weekStart: { gte: toWeekStart(start), lte: toWeekStart(walkEnd) } },
      include: {
        days: {
          include: {
            slots: {
              where: { parentSlotId: null },
              orderBy: { sortOrder: "asc" },
              include: { lesson: { select: { id: true, sourceRef: true, seriesId: true, recordingDate: true, startTimecode: true, endTimecode: true, videoDurationSec: true } } },
            },
          },
        },
      },
    }),
    prisma.seriesWindow.findMany({ orderBy: { startDate: "asc" } }),
    prisma.lineupSlot.findMany({
      where: { lesson: { seriesId: { not: null } }, day: { lineup: { weekStart: { gte: toWeekStart(addDays(today, -RECENT_DAYS - 7)) } } } },
      select: { lesson: { select: { seriesId: true } }, day: { select: { dayOfWeek: true, lineup: { select: { weekStart: true } } } } },
    }),
  ]);

  const seriesById = new Map(seriesRows.map((s) => [s.id, s]));
  const componentById = new Map(components.map((c) => [c.id, c]));

  // ── Which series are active when ────────────────────────────────────────────
  const windowsBySeries = new Map<string, { id: string; start: Date; end: Date | null }[]>();
  for (const w of windowRows) {
    const arr = windowsBySeries.get(w.seriesId) ?? [];
    arr.push({ id: w.id, start: w.startDate, end: w.endDate });
    windowsBySeries.set(w.seriesId, arr);
  }
  // Replacements: a window with slotSeriesId runs that series' template slots during the window.
  const replacements = new Map<string, { seriesId: string; start: Date; end: Date | null }[]>();
  for (const w of windowRows) {
    if (!w.slotSeriesId) continue;
    replacements.set(w.slotSeriesId, [...(replacements.get(w.slotSeriesId) ?? []), { seriesId: w.seriesId, start: w.startDate, end: w.endDate }]);
  }
  /** the series that actually fills a template item written for `templateSeriesId` on `day` */
  const effectiveSeriesId = (templateSeriesId: string, day: Date): string =>
    replacements.get(templateSeriesId)?.find((r) => r.start <= day && (!r.end || day <= r.end))?.seriesId ?? templateSeriesId;
  const lastSeen = new Map<string, number>();
  for (const s of recentSlots) {
    const sid = s.lesson?.seriesId;
    if (!sid) continue;
    const t = addDays(s.day.lineup.weekStart, s.day.dayOfWeek).getTime();
    if (t <= today.getTime()) lastSeen.set(sid, Math.max(lastSeen.get(sid) ?? 0, t));
  }
  function isActive(seriesId: string, day: Date): boolean {
    const ser = seriesById.get(seriesId);
    if (!ser) return false;
    const ws = windowsBySeries.get(seriesId);
    if (ws && ws.length > 0) return ws.some((w) => w.start <= day && (!w.end || day <= w.end));
    if (ser.consumptionMode === "continuous") return true;
    const seen = lastSeen.get(seriesId);
    return seen != null && today.getTime() - seen <= RECENT_DAYS * DAY_MS;
  }

  // ── Rule sets → per-weekday sessions ────────────────────────────────────────
  const ruleSets = ruleRows.map((r) => ({ ...r, ...parseTemplate(r.dayTemplate), days: parseDays(r.daysOfWeek) }));
  const sessionsForDow = (dow: number) =>
    ruleSets.filter((r) => (r.days ? r.days.includes(dow) : !!r.isDefault) && r.items.length > 0);

  const scheduledSeriesIds = new Set<string>();
  for (const r of ruleSets) for (const { it } of r.items) if (it.kind === "dynamic" && it.contentType === "lesson") scheduledSeriesIds.add(it.seriesId);
  for (const [slotId, reps] of Array.from(replacements)) if (scheduledSeriesIds.has(slotId)) for (const r of reps) scheduledSeriesIds.add(r.seriesId);

  // ── Series consumption state (in memory, mirrors series-consumption.ts) ─────
  const pinnedLessonIds = new Set(entries.filter((e) => e.pinned && e.lessonId).map((e) => e.lessonId as string));
  const unitsBySeries = new Map<string, Unit[]>();
  const hol = await holidayCatalogue();
  const poolBySeries = new Map<string, PoolEntry[]>();
  const poolCountAtStart = new Map<string, number>();
  const pendingBySeries = new Map<string, number>();
  const totalBySeries = new Map<string, number>();

  const lessons = await prisma.lesson.findMany({
    where: { seriesId: { in: seriesRows.map((s) => s.id) }, approvalStatus: { not: "used" } },
    include: { parts: { orderBy: { partNumber: "asc" } } },
  });
  const lessonById = new Map(lessons.map((l) => [l.id, l]));
  const slotUse = await prisma.lineupSlot.findMany({
    where: { lessonId: { in: lessons.map((l) => l.id) } },
    select: { lessonId: true, lessonPartId: true, startTimecode: true, endTimecode: true },
  });
  const usedParts = new Set(slotUse.map((s) => s.lessonPartId).filter((x): x is string => !!x));
  const maxEnd = new Map<string, number>();
  const touched = new Set<string>();
  for (const s of slotUse) {
    if (!s.lessonId) continue;
    touched.add(s.lessonId);
    const l = lessonById.get(s.lessonId);
    const endSec = l?.endTimecode ? timecodeToSeconds(l.endTimecode) : l?.videoDurationSec ?? 0;
    const e = s.startTimecode && s.endTimecode ? timecodeToSeconds(s.endTimecode) : endSec;
    maxEnd.set(s.lessonId, Math.max(maxEnd.get(s.lessonId) ?? 0, e));
  }

  for (const series of seriesRows) {
    const mine = lessons.filter((l) => l.seriesId === series.id);
    totalBySeries.set(series.id, mine.length);
    pendingBySeries.set(series.id, mine.filter((l) => l.approvalStatus === "pending").length);
    if (series.consumptionMode !== "continuous") {
      const pool: PoolEntry[] = [];
      for (const l of mine) {
        if (touched.has(l.id) || pinnedLessonIds.has(l.id)) continue;
        // already aired: a broadcast date in the past (the lessons stay "approved"/"pending" in the library)
        const aired = (d: Date | null | undefined) => !!d && d.getTime() < today.getTime();
        if (l.parts.length === 0 && aired(l.broadcastDate)) continue;
        const article = l.articleReadingSec ?? 0;
        if (l.parts.length === 0) {
          if (l.videoDurationSec == null) continue;
          pool.push({ lessonId: l.id, partId: null, label: lessonLabel(l, series.name), totalSec: l.videoDurationSec + article, articleSec: article, videoSec: l.videoDurationSec, assignedDate: l.broadcastDate?.getTime() ?? null, holidays: holidayKeysFrom(l.kmTagIds, hol.keyById) });
          continue;
        }
        let first = true;
        for (const p of l.parts) {
          if (usedParts.has(p.id)) { first = false; continue; }
          if (aired(p.broadcastDate ?? l.broadcastDate)) { first = false; continue; }
          if (!p.startTimecode || !p.endTimecode) continue;
          const cut = timecodeToSeconds(p.endTimecode) - timecodeToSeconds(p.startTimecode);
          if (cut <= 0) continue;
          pool.push({ lessonId: l.id, partId: p.id, label: `${lessonLabel(l, series.name)} · חלק ${p.partNumber}`, totalSec: cut + (first ? article : 0), articleSec: first ? article : 0, videoSec: cut, assignedDate: p.broadcastDate?.getTime() ?? null, holidays: holidayKeysFrom(l.kmTagIds, hol.keyById) });
          first = false;
        }
      }
      pool.sort((a, b) => a.label.localeCompare(b.label, "he") || a.lessonId.localeCompare(b.lessonId));
      poolBySeries.set(series.id, pool);
      poolCountAtStart.set(series.id, pool.length);
      continue;
    }
    const units: Unit[] = [];
    for (const l of mine) {
      if (pinnedLessonIds.has(l.id)) continue;
      const key = l.collectionOrder ?? l.broadcastDate?.getTime() ?? l.recordingDate?.getTime() ?? Infinity;
      if (l.parts.length > 0) {
        for (const p of l.parts) {
          if (!p.startTimecode || !p.endTimecode || usedParts.has(p.id)) continue;
          const dur = timecodeToSeconds(p.endTimecode) - timecodeToSeconds(p.startTimecode);
          if (dur <= 0) continue;
          units.push({ lessonId: l.id, partId: p.id, label: `${lessonLabel(l, series.name)} · חלק ${p.partNumber}`, sortKey: p.broadcastDate?.getTime() ?? key, tieBreak: p.startTimecode, remainingSec: dur, atomic: true, fromSec: timecodeToSeconds(p.startTimecode), toSec: timecodeToSeconds(p.endTimecode) });
        }
      } else {
        const startSec = l.startTimecode ? timecodeToSeconds(l.startTimecode) : 0;
        const endSec = l.endTimecode ? timecodeToSeconds(l.endTimecode) : l.videoDurationSec ?? 0;
        const consumedTo = maxEnd.get(l.id) ?? startSec;
        if (touched.has(l.id) && consumedTo >= endSec - FULLY_CONSUMED_EPSILON_SEC) continue;
        units.push({ lessonId: l.id, partId: null, label: lessonLabel(l, series.name), sortKey: key, tieBreak: l.startTimecode ?? "", remainingSec: Math.max(0, endSec - consumedTo), atomic: false, fromSec: consumedTo, toSec: endSec });
      }
    }
    units.sort((a, b) => a.sortKey - b.sortKey || a.tieBreak.localeCompare(b.tieBreak) || a.lessonId.localeCompare(b.lessonId));
    unitsBySeries.set(series.id, units);
  }
  const orderUnknownIds = new Set<string>();
  Array.from(unitsBySeries).forEach(([id, u]) => {
    if (u.length > 1 && u.every((x) => !Number.isFinite(x.sortKey))) orderUnknownIds.add(id);
  });
  const remainingAtStart = new Map<string, number>();
  Array.from(unitsBySeries).forEach(([id, u]) => remainingAtStart.set(id, u.length));
  const projectedEnd = new Map<string, string | null>();

  // Person-pinned lessons per (day, series) override the auto-pick for that day.
  const entryLessonIds = entries.map((e) => e.lessonId).filter((x): x is string => !!x);
  const entryLessons = entryLessonIds.length
    ? await prisma.lesson.findMany({ where: { id: { in: entryLessonIds } }, select: { id: true, sourceRef: true, seriesId: true, recordingDate: true, videoDurationSec: true, startTimecode: true, endTimecode: true, articleReadingSec: true } })
    : [];
  const entryLessonById = new Map(entryLessons.map((l) => [l.id, l]));
  const pins = new Map<string, { entryId: string; lessonId: string; partId: string | null }>();
  // Per-day "skip this series today" entries: the series does not run that day and its cursor
  // does not advance, so the next lesson simply moves to the next day it does run.
  const skips = new Set<string>();
  for (const e of entries) if (e.kind === "skip" && e.seriesId) skips.add(`${isoDay(e.date)}|${e.seriesId}`);
  for (const e of entries) {
    if (!e.pinned || e.kind !== "lesson" || !e.lessonId) continue;
    const sid = e.seriesId ?? entryLessonById.get(e.lessonId)?.seriesId;
    if (sid) pins.set(`${isoDay(e.date)}|${sid}`, { entryId: e.id, lessonId: e.lessonId, partId: e.lessonPartId ?? null });
  }

  // ── Index real lineups, events, entries by day ──────────────────────────────
  const realByDay = new Map<string, { sessionIndex: number; label: string | null; start: string | null; slots: (typeof lineups)[number]["days"][number]["slots"] }[]>();
  for (const lu of lineups) {
    for (const d of lu.days) {
      const key = isoDay(addDays(lu.weekStart, d.dayOfWeek));
      const arr = realByDay.get(key) ?? [];
      arr.push({ sessionIndex: d.sessionIndex, label: d.sessionLabel ?? null, start: d.broadcastStartTime ?? null, slots: d.slots });
      realByDay.set(key, arr);
    }
  }

  const eventOut = (e: (typeof events)[number]): PlanEventOut => ({
    id: e.id,
    titleHe: e.titleHe,
    titleEn: e.titleEn,
    date: isoDay(e.date),
    endDate: e.endDate ? isoDay(e.endDate) : null,
    startTime: e.startTime,
    endTime: e.endTime,
    allDay: e.allDay,
    isHoliday: e.isHoliday,
    regularMode: e.regularMode,
    continueSeriesIds: e.continueSeriesIds ? (JSON.parse(e.continueSeriesIds) as string[]) : null,
    source: e.source,
    studyLink: e.studyLink,
  });
  const eventsOn = (day: Date) =>
    events.filter((e) => {
      const last = e.endDate ?? e.date;
      return e.date <= day && day <= last;
    });
  const entriesByDay = new Map<string, typeof entries>();
  for (const e of entries) {
    const k = isoDay(e.date);
    entriesByDay.set(k, [...(entriesByDay.get(k) ?? []), e]);
  }

  // Holiday material is only planned in its holiday's window: the week before through the last day.
  const holidayWindows = events.flatMap((e) => {
    const title = [e.titleHe, e.titleEn].filter(Boolean).join(" ").replace(/[״“”]/g, '"');
    const keys = Array.from(new Set([...holidayKeysOfTitle(e.titleHe, e.titleEn), ...hol.keys.filter((k) => title.includes(k.label)).map((k) => k.key)]));
    const endMs = (e.endDate ?? e.date).getTime();
    return keys.map((key) => ({ key, from: e.date.getTime() - 7 * DAY_MS, to: endMs }));
  });
  const inHolidayWindow = (keys: string[], day: Date) =>
    holidayWindows.some((w) => keys.includes(w.key) && day.getTime() >= w.from && day.getTime() <= w.to);

  function pickFromPool(seriesId: string, day: Date, remainingSec: number | null): { entry: PoolEntry; overflowSec: number } | null {
    const full = poolBySeries.get(seriesId);
    if (!full || full.length === 0) return null;
    const pool = full.filter((p) => p.holidays.length === 0 || inHolidayWindow(p.holidays, day) || p.assignedDate === day.getTime());
    if (pool.length === 0) return null;
    let idx = pool.findIndex((p) => p.assignedDate === day.getTime());
    if (idx < 0) {
      if (remainingSec == null) idx = 0;
      else {
        // Never overflow the day: the longest lesson that still fits; if none fits, the shortest.
        let fitSec = -1, fitIdx = -1, shortSec = Infinity, shortIdx = 0;
        pool.forEach((p, i) => {
          if (p.totalSec <= remainingSec && p.totalSec > fitSec) { fitSec = p.totalSec; fitIdx = i; }
          if (p.totalSec < shortSec) { shortSec = p.totalSec; shortIdx = i; }
        });
        idx = fitIdx >= 0 ? fitIdx : shortIdx;
      }
    }
    const picked = pool[idx];
    full.splice(full.indexOf(picked), 1);
    const overflowSec = remainingSec != null && picked.assignedDate !== day.getTime() ? Math.max(0, picked.totalSec - remainingSec) : 0;
    // later parts of a lesson no longer carry the shared article's reading time
    if (picked.partId) for (const p of full) if (p.lessonId === picked.lessonId) { p.totalSec = Math.max(0, p.totalSec - p.articleSec); p.articleSec = 0; }
    return { entry: picked, overflowSec };
  }

  const mins = (sec: number) => `${Math.max(1, Math.round(sec / 60))} דק׳`;

  // ── Walk day by day ─────────────────────────────────────────────────────────
  const days: DayPlan[] = [];
  const endMs = walkEnd.getTime();
  for (let day = new Date(start); day.getTime() <= endMs; day = addDays(day, 1)) {
    const key = isoDay(day);
    const dow = day.getUTCDay();
    const dayEvents = eventsOn(day);
    const skipEvents = dayEvents.filter((e) => e.regularMode === "skip");
    const partialEvents = dayEvents.filter((e) => e.regularMode === "partial");
    const regular: DayPlan["regular"] = skipEvents.length ? "skip" : partialEvents.length ? "partial" : "run";
    const allowedSeries = new Set(partialEvents.flatMap((e) => (e.continueSeriesIds ? (JSON.parse(e.continueSeriesIds) as string[]) : [])));

    const plan: DayPlan = {
      date: key,
      dow,
      weekStart: isoDay(toWeekStart(day)),
      source: "none",
      regular,
      events: dayEvents.map(eventOut),
      entries: (entriesByDay.get(key) ?? []).map((e) => ({ id: e.id, kind: e.kind, seriesId: e.seriesId, lessonId: e.lessonId, label: e.label ?? (e.lessonId ? entryLessonById.get(e.lessonId)?.sourceRef ?? null : null), notes: e.notes, pinned: e.pinned, sessionIndex: e.sessionIndex })),
      sessions: [],
      warnings: [],
      holidayKeys: Array.from(new Set(skipEvents.flatMap((e) => holidayKeysOfTitle(e.titleHe, e.titleEn)))),
    };

    const real = realByDay.get(key);
    const hasReal = !!real && real.some((s) => s.slots.length > 0);
    if (hasReal) {
      plan.source = "lineup";
      plan.sessions = real!
        .sort((a, b) => a.sessionIndex - b.sessionIndex)
        .map((s) => {
          let t = safeStartSec(s.start);
          const parts: MainPart[] = [];
          for (const sl of s.slots) {
            const dur = realSlotSec(sl);
            const startSec = t;
            if (t != null) t += dur;
            if (!isMainSlot(sl.slotType)) continue;
            // an empty placeholder (no lesson, no length) is not a "main part"
            if (!sl.lessonId && dur <= 0) continue;
            const ser = sl.lesson?.seriesId ? seriesById.get(sl.lesson.seriesId) : null;
            parts.push({
              slotType: sl.slotType,
              label: sl.lesson?.sourceRef ?? sl.label ?? SLOT_TYPE_LABELS[sl.slotType as SlotType] ?? sl.slotType,
              seriesId: ser?.id ?? null,
              seriesName: ser?.name ?? null,
              color: ser?.color ?? null,
              lessonId: sl.lessonId,
              durationSec: dur || sl.durationSec,
              projected: false,
              startTime: startSec != null ? clock(startSec) : null,
              endTime: startSec != null && dur > 0 ? clock(startSec + dur) : null,
              lessonDate: sl.lesson?.recordingDate ? isoDay(sl.lesson.recordingDate) : null,
            });
          }
          return { sessionIndex: s.sessionIndex, label: s.label, parts };
        })
        .filter((s) => s.parts.length > 0);
    } else if (day >= today && regular !== "skip") {
      // Project the regular program.
      const sessions: SessionPlan[] = [];
      const applySessions: ApplySession[] = [];
      let idx = 0;
      for (const rs of sessionsForDow(dow)) {
        const parts: MainPart[] = [];
        const skipItemIndexes: number[] = [];
        const skipNotes: string[] = [];
        const skipFor = (seriesId: string, why: string) => {
          const note = `${seriesById.get(seriesId)?.name ?? seriesId}: ${why}`;
          if (!skipNotes.includes(note)) skipNotes.push(note);
        };
        const resolutions: ApplySession["resolutions"] = {};
        const seriesOverrides: ApplySession["seriesOverrides"] = {};

        // Which dynamic lesson items run today, and why not otherwise.
        const runs = (seriesId: string): boolean => {
          if (!seriesById.has(seriesId)) return false;
          if (regular === "partial" && !allowedSeries.has(seriesId)) return false;
          if (skips.has(`${key}|${seriesId}`)) return false;
          if (!isActive(seriesId, day)) return false;
          const ser = seriesById.get(seriesId)!;
          if (ser.consumptionMode !== "continuous") {
            const pinned = pins.has(`${key}|${seriesId}`);
            if (!pinned && (poolBySeries.get(seriesId)?.length ?? 0) === 0) return false; // empty approved pool: never planned
          }
          return true;
        };

        // What a continuous series plays today: a pinned lesson (admin choice) or the next lesson in
        // series order. Lessons are never cut here — only whole lessons, or whole parts when the
        // lesson is split into parts (same as apply-day).
        const contFor = (seriesId: string) => {
          const pin = pins.get(`${key}|${seriesId}`);
          if (pin) {
            const l = lessonById.get(pin.lessonId);
            const part = pin.partId ? l?.parts.find((x) => x.id === pin.partId) : null;
            const range = part?.startTimecode && part.endTimecode ? timecodeToSeconds(part.endTimecode) - timecodeToSeconds(part.startTimecode)
              : l?.startTimecode && l.endTimecode ? timecodeToSeconds(l.endTimecode) - timecodeToSeconds(l.startTimecode)
              : l?.videoDurationSec ?? 0;
            const ser = seriesById.get(seriesId);
            return { lessonId: pin.lessonId, partId: pin.partId, label: l ? lessonLabel(l, ser?.name ?? null) : ser?.name ?? "", durationSec: range, entryId: pin.entryId as string | null, unit: null as Unit | null };
          }
          const u = unitsBySeries.get(seriesId)?.[0];
          return u ? { lessonId: u.lessonId, partId: u.partId, label: u.label, durationSec: u.remainingSec, entryId: null as string | null, unit: u as Unit | null } : null;
        };

        // Budget left for pickable lessons (mirrors apply-day's resolveAll accounting).
        const from0 = rs.start ?? 0;
        const to0 = rs.cutoff ?? Number.MAX_SAFE_INTEGER;
        let preSec = 0, inWindowSec = 0;
        for (const { idx: i, it } of rs.items) {
          if (i >= to0) continue;
          let sec = 0;
          if (it.kind === "fixed") sec = it.nested ? 0 : (it.componentId ? componentById.get(it.componentId)?.defaultDurationSec : it.durationSec) ?? 0;
          else if (it.contentType === "live") sec = it.nested ? 0 : it.plannedDurationSec;
          else if (!it.nested) {
            const eff = effectiveSeriesId(it.seriesId, day);
            if (seriesById.get(eff)?.consumptionMode === "continuous" && runs(eff)) sec = contFor(eff)?.durationSec ?? 0;
          }
          if (i < from0) preSec += sec; else inWindowSec += sec;
        }
        const windowSec = rs.broadcastEndTime ? computeDayTotalSec(rs.broadcastStartTime, rs.broadcastEndTime) : rs.targetDurationSec;
        const remainingForPickable = windowSec != null ? Math.max(0, windowSec - preSec - inWindowSec) : null;

        // Clock position within the session: start + durations of everything before (nested items
        // share their parent's time, as in the lineup).
        let t = safeStartSec(rs.broadcastStartTime);
        const place = (part: MainPart, nested: boolean | undefined) => {
          const dur = part.durationSec ?? 0;
          const l = part.lessonId ? lessonById.get(part.lessonId) : null;
          // an empty placeholder (no lesson, no length) is not a "main part"
          if (!part.lessonId && dur <= 0) return;
          parts.push({
            ...part,
            startTime: t != null ? clock(t) : null,
            endTime: t != null && dur > 0 ? clock(t + dur) : null,
            lessonDate: l?.recordingDate ? isoDay(l.recordingDate) : null,
          });
          if (t != null && !nested) t += dur;
        };
        const advance = (sec: number, nested: boolean | undefined) => { if (t != null && !nested) t += sec; };
        const picks = new Map<string, { lessonId: string; partId: string | null; label: string; articleSec: number; videoSec: number; auto: boolean; entryId: string | null }>();

        for (const { idx: itemIdx, it } of rs.items) {
          if (it.kind === "fixed") {
            const comp = it.componentId ? componentById.get(it.componentId) : null;
            const type = comp?.slotType ?? it.slotType;
            const dur = comp?.defaultDurationSec ?? it.durationSec ?? 0;
            if (!isMainSlot(type)) { advance(dur, it.nested); continue; }
            place({ slotType: type, label: it.label ?? comp?.defaultLabel ?? comp?.name ?? type, durationSec: dur || null, projected: true }, it.nested);
            continue;
          }
          if (it.contentType === "live") {
            if (isMainSlot(it.slotType)) place({ slotType: it.slotType, label: it.label ?? it.slotType, durationSec: it.plannedDurationSec, projected: true }, it.nested);
            else advance(it.plannedDurationSec, it.nested);
            continue;
          }
          // dynamic lesson item
          const series = seriesById.get(effectiveSeriesId(it.seriesId, day));
          if (!series) continue;
          const replaced = series.id !== it.seriesId;
          if (replaced) seriesOverrides[itemIdx] = series.id;
          if (!runs(series.id)) {
            skipItemIndexes.push(itemIdx);
            const ser = series;
            if (skips.has(`${key}|${ser.id}`)) skipFor(ser.id, "דילוג שנקבע ליום הזה");
            else if (regular === "partial" && !allowedSeries.has(ser.id)) skipFor(ser.id, "לא ממשיכה באירוע של היום");
            else if (!isActive(ser.id, day)) skipFor(ser.id, "לא פעילה בתקופה הזו");
            else if (ser.consumptionMode !== "continuous") {
              const pending = pendingBySeries.get(ser.id) ?? 0;
              skipFor(ser.id, `אין שיעורים שלא שודרו${pending ? ` (${pending} ממתינים לאישור)` : ""}`);
            } else skipFor(ser.id, "לא מתוכננת");
            continue;
          }
          const base = { seriesId: series.id, seriesName: series.name, color: series.color, projected: true };
          if (series.consumptionMode === "continuous") {
            const c = contFor(series.id);
            if (!c) { if (!projectedEnd.has(series.id)) projectedEnd.set(series.id, isoDay(addDays(day, -1))); skipItemIndexes.push(itemIdx); skipFor(series.id, "הסדרה הסתיימה"); continue; }
            place({ ...base, slotType: "recorded_lesson", label: c.label, lessonId: c.lessonId, lessonPartId: c.partId, durationSec: c.durationSec, ...(c.entryId ? { auto: false, entryId: c.entryId } : {}) }, it.nested);
            // Always tell apply-day exactly which lesson (and range) the preview showed: its own
            // "next lesson" only knows the lineups already created, not the projected days before this one.
            resolutions[itemIdx] = { lessonId: c.lessonId, lessonPartId: c.partId, ...(!c.entryId && c.unit ? { startSec: c.unit.fromSec, endSec: c.unit.toSec } : {}) };
            if (!c.entryId && c.unit) {
              const units = unitsBySeries.get(series.id) ?? [];
              units.shift();
              if (units.length === 0 && !projectedEnd.has(series.id)) projectedEnd.set(series.id, key);
            }
            continue;
          }
          // pickable: one pick per series per session; article/video halves of a pair share it
          let pick = picks.get(series.id);
          if (!pick) {
            const pin = pins.get(`${key}|${series.id}`);
            if (pin) {
              const l = lessonById.get(pin.lessonId);
              const part = pin.partId ? l?.parts.find((x) => x.id === pin.partId) : null;
              const cut = part?.startTimecode && part.endTimecode ? timecodeToSeconds(part.endTimecode) - timecodeToSeconds(part.startTimecode) : l?.videoDurationSec ?? 0;
              pick = { lessonId: pin.lessonId, partId: pin.partId, label: l ? lessonLabel(l, series.name) : series.name, articleSec: l?.articleReadingSec ?? 0, videoSec: cut, auto: false, entryId: pin.entryId };
              const over = (pick.articleSec + pick.videoSec) - (remainingForPickable ?? Infinity);
              if (remainingForPickable != null && over > 60) plan.warnings.push(`${series.name}: השיעור שהוצמד ארוך מהזמן הפנוי (${mins(remainingForPickable)}) — יחרוג ב־${mins(over)} אם לא יחתכו`);
            } else {
              const res = pickFromPool(series.id, day, remainingForPickable);
              if (!res) { skipItemIndexes.push(itemIdx); skipFor(series.id, "אין שיעורים שנותרו (שלא שודרו)"); continue; }
              const picked = res.entry;
              if (res.overflowSec > 60 && remainingForPickable != null) {
                plan.warnings.push(`${series.name}: כל השיעורים שנותרו ארוכים מהזמן הפנוי (${mins(remainingForPickable)}) — השיעור הקצר ביותר יחרוג ב־${mins(res.overflowSec)} אם לא יחתכו`);
              }
              pick = { lessonId: picked.lessonId, partId: picked.partId, label: picked.label, articleSec: picked.articleSec, videoSec: picked.videoSec, auto: true, entryId: null };
            }
            picks.set(series.id, pick);
          }
          resolutions[itemIdx] = { lessonId: pick.lessonId, lessonPartId: pick.partId };
          const common = { ...base, label: pick.label, lessonId: pick.lessonId, lessonPartId: pick.partId, auto: pick.auto, entryId: pick.entryId };
          // apply-day: part "video" -> recording only, "article" -> article only, none -> both
          if (it.part !== "video" && pick.articleSec > 0) place({ ...common, slotType: "article_reading", durationSec: pick.articleSec }, it.nested);
          if (it.part !== "article") place({ ...common, slotType: "recorded_lesson", durationSec: pick.videoSec || null }, it.nested);
        }
        sessions.push({ sessionIndex: idx, label: rs.name, parts });
        applySessions.push({ sessionIndex: idx, ruleSetId: rs.id, name: rs.name, resolutions, seriesOverrides, skipItemIndexes, skipNotes });
        idx++;
      }
      plan.sessions = sessions.filter((s) => s.parts.length > 0);
      if (plan.sessions.length) plan.source = "projected";
      plan.applySessions = applySessions;
    }
    // Holiday lessons a person pinned for this day (kind "holiday"): shown as the day's main parts.
    if (!hasReal) {
      const parts: MainPart[] = [];
      for (const e of entriesByDay.get(key) ?? []) {
        if (e.kind !== "holiday" || !e.lessonId) continue;
        const l = entryLessonById.get(e.lessonId);
        if (!l) continue;
        const ser = l.seriesId ? seriesById.get(l.seriesId) : null;
        const cutSec = l.startTimecode && l.endTimecode ? Math.max(0, timecodeToSeconds(l.endTimecode) - timecodeToSeconds(l.startTimecode)) : 0;
        const common = {
          label: l.sourceRef ?? "שיעור לחג", seriesId: ser?.id ?? null, seriesName: ser?.name ?? "חומר לחג", color: ser?.color ?? "#f59e0b",
          lessonId: l.id, lessonPartId: null, projected: true, auto: false, entryId: e.id, holiday: true,
          lessonDate: l.recordingDate ? isoDay(l.recordingDate) : null,
        };
        if (l.articleReadingSec) parts.push({ ...common, slotType: "article_reading", durationSec: l.articleReadingSec });
        parts.push({ ...common, slotType: "recorded_lesson", durationSec: cutSec || l.videoDurationSec || null });
      }
      if (parts.length) {
        plan.sessions = [...plan.sessions, { sessionIndex: plan.sessions.length, label: "חומרים לחג", parts }];
        if (plan.source === "none") plan.source = "projected";
      }
    }
    if (day <= rangeEnd && key >= isoDay(from)) days.push(plan);
  }

  // Transcript + video links per lesson, for the content team's review.
  const linkIds = new Set<string>();
  for (const d of days) for (const se of d.sessions) for (const p of se.parts) if (p.lessonId) linkIds.add(p.lessonId);
  if (linkIds.size > 0) {
    const rows = await prisma.lesson.findMany({
      where: { id: { in: Array.from(linkIds) } },
      select: { id: true, transcriptionLink: true, videoLink: true, kmPageLink: true },
    });
    const byId = new Map(rows.map((r) => [r.id, { transcript: r.transcriptionLink, video: r.videoLink || r.kmPageLink }]));
    for (const d of days) for (const se of d.sessions) for (const p of se.parts) {
      const l = p.lessonId ? byId.get(p.lessonId) : null;
      if (l && (l.transcript || l.video)) p.links = l;
    }
  }

  const summaries: SeriesSummary[] = seriesRows.map((s) => {
    const remaining = s.consumptionMode === "continuous" ? remainingAtStart.get(s.id) ?? 0 : poolCountAtStart.get(s.id) ?? 0;
    const end = projectedEnd.get(s.id) ?? null;
    const soon = end != null && new Date(end + "T00:00:00.000Z") <= addDays(today, ENDING_SOON_DAYS);
    const inTemplate = scheduledSeriesIds.has(s.id);
    const active = isActive(s.id, today);
    return {
      id: s.id,
      name: s.name,
      color: s.color,
      mode: s.consumptionMode,
      remaining,
      total: totalBySeries.get(s.id) ?? 0,
      pending: pendingBySeries.get(s.id) ?? 0,
      projectedEnd: end,
      endingSoon: soon && inTemplate,
      orderUnknown: orderUnknownIds.has(s.id),
      inTemplate,
      active,
      running: inTemplate && active && remaining > 0,
      windows: (windowsBySeries.get(s.id) ?? []).map((w) => ({ id: w.id, startDate: isoDay(w.start), endDate: w.end ? isoDay(w.end) : null })),
    };
  });

  return { from: isoDay(from), to: isoDay(rangeEnd), days, series: summaries };
}
