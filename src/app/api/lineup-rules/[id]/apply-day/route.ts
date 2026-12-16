import { adjustNarratorScripts } from "@/lib/article-intro";
import { NextRequest, NextResponse } from "next/server";
import { Lesson, LessonPart } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { syncDayReviewSafe } from "@/lib/review";
import { computeRemainingForPickableSec, distributeSlack } from "@/lib/day-budget";
import { getNextLessonForSeries, getBestFitCandidates, findLessonAssignedForDate, NextLessonResult, PickableCandidate } from "@/lib/series-consumption";
import { secondsToTimecode, timecodeToSeconds } from "@/lib/timecodes";
import { dayDate } from "@/lib/dates";
import { resolveLessonWords } from "@/lib/lesson-words";
import { TemplateItemV2, DynamicLessonTemplateItem } from "@/types";

type LegacyTemplateSlot = {
  type: string; slotType?: string; componentId?: string; label?: string;
  durationSec?: number; startTimecode?: string; endTimecode?: string; partNumber?: number;
  narratorScript?: string; transitionType?: string; mediaCode?: string;
  language?: string; hasSubtitles?: boolean; hasWorkshopQuestions?: boolean; notes?: string;
};
type TemplateSlot = TemplateItemV2 | LegacyTemplateSlot;

function isV2(item: TemplateSlot): item is TemplateItemV2 {
  return "kind" in item;
}

// Pre-resolved data needed both to preview an item and, if confirmed, to commit it.
type ResolvedItem =
  | { index: number; kind: "fixed"; slotType: string; durationSec: number; partNumber: number | null }
  | { index: number; kind: "legacy"; slotType: string; durationSec: number; partNumber: number | null }
  | { index: number; kind: "live"; slotType: string; durationSec: number; label?: string; lineupLink: string | null }
  | { index: number; kind: "continuous"; seriesId: string; next: NextLessonResult | null }
  | { index: number; kind: "pickable"; seriesId: string; part?: "article" | "video"; candidates: PickableCandidate[]; assignedLessonId: string | null; assignedPartId: string | null }
  | { index: number; kind: "pickable-linked"; seriesId: string; linkedIndex: number };

async function resolveAll(
  templateSlots: TemplateSlot[],
  broadcastStartTime: string,
  broadcastEndTime: string | null,
  contentStartIndex: number | null,
  contentCutoffIndex: number | null,
  targetDate: Date | null,
  dayId: string,
  skipItemIndexes: ReadonlySet<number> = new Set()
): Promise<{ resolved: ResolvedItem[]; remainingForPickableSec: number | null; liveInWindow: { index: number; authoredSec: number }[] }> {
  const resolved: ResolvedItem[] = [];
  // Matches DayTimeSummary exactly: pre-content time reduces the window, content-window time is
  // compared against what's left, and anything at/after the cutoff is excluded from both sides.
  const from = contentStartIndex ?? 0;
  const to = contentCutoffIndex ?? templateSlots.length;
  let preContentSec = 0;
  let fixedItemsSec = 0;
  let continuousActualSec = 0;
  let liveAuthoredSec = 0;
  const pendingPickable: { index: number; item: DynamicLessonTemplateItem }[] = [];
  const articleIndexBySeriesId = new Map<string, number>();
  const liveInWindow: { index: number; authoredSec: number }[] = [];

  function addSec(index: number, sec: number, bucket: "fixed" | "continuous" = "fixed") {
    if (index < from) {
      preContentSec += sec;
    } else if (index < to) {
      if (bucket === "continuous") continuousActualSec += sec;
      else fixedItemsSec += sec;
    }
    // index >= to: excluded entirely, same as DayTimeSummary
  }

  for (let index = 0; index < templateSlots.length; index++) {
    // Items the caller (planning apply-week) marked as not running that day: no slot, no budget.
    if (skipItemIndexes.has(index)) continue;
    const item = templateSlots[index];

    if (!isV2(item)) {
      // Legacy shape (type: "fixed"|"lesson"|"article") - preserved as-is, not resolved dynamically.
      let sec = 0;
      if (item.type === "fixed") {
        const component = item.componentId ? await prisma.lineupComponent.findUnique({ where: { id: item.componentId } }) : null;
        sec = component?.defaultDurationSec ?? item.durationSec ?? 0;
        addSec(index, sec);
      }
      resolved.push({ index, kind: "legacy", slotType: item.slotType ?? "custom", durationSec: sec, partNumber: item.partNumber ?? null });
      continue;
    }

    if (item.kind === "fixed") {
      const component = item.componentId ? await prisma.lineupComponent.findUnique({ where: { id: item.componentId } }) : null;
      const sec = component?.defaultDurationSec ?? item.durationSec ?? 0;
      // Nested items share their parent's clock time rather than occupying their own (same
      // convention as DayTimeSummary's slotDur) - they don't consume separate budget.
      if (!item.nested) addSec(index, sec);
      resolved.push({ index, kind: "fixed", slotType: component?.slotType ?? item.slotType, durationSec: sec, partNumber: item.partNumber ?? null });
      continue;
    }

    if (item.contentType === "live") {
      const lineupLink = targetDate != null ? item.lineupLinksByDay?.[String(targetDate.getUTCDay())] ?? null : null;
      resolved.push({ index, kind: "live", slotType: item.slotType, durationSec: item.plannedDurationSec, label: item.label, lineupLink });
      if (!item.nested) {
        if (index < from) {
          preContentSec += item.plannedDurationSec;
        } else if (index < to) {
          liveAuthoredSec += item.plannedDurationSec;
          liveInWindow.push({ index, authoredSec: item.plannedDurationSec });
        }
      }
      continue;
    }

    // contentType === "lesson"
    if (item.part === "video" && articleIndexBySeriesId.has(item.seriesId)) {
      // The article half (earlier in this same template) already searched/will search for a
      // candidate whose combined video+article time fits the budget - this half just reuses
      // whatever gets chosen there, so it contributes nothing further to the budget itself.
      resolved.push({ index, kind: "pickable-linked", seriesId: item.seriesId, linkedIndex: articleIndexBySeriesId.get(item.seriesId)! });
      continue;
    }

    const series = await prisma.series.findUnique({ where: { id: item.seriesId } });
    if (!series) continue;

    if (series.consumptionMode === "continuous") {
      const next = await getNextLessonForSeries(prisma, item.seriesId, targetDate, dayId);
      resolved.push({ index, kind: "continuous", seriesId: item.seriesId, next });
      if (next && !item.nested) {
        addSec(index, Math.max(0, next.endSec - next.resumeFromSec), "continuous");
      }
      continue;
    }

    // pickable - defer ranking until the remaining budget is known (self-contained item, or the
    // "article" half of a split pair; either way this is where the real search happens). But an
    // explicit date assignment (checked regardless of series mode) still wins over ranking.
    const assigned = targetDate ? await findLessonAssignedForDate(prisma, item.seriesId, targetDate, dayId) : null;
    pendingPickable.push({ index, item });
    resolved.push({ index, kind: "pickable", seriesId: item.seriesId, part: item.part, candidates: [], assignedLessonId: assigned?.lesson.id ?? null, assignedPartId: assigned?.part?.id ?? null });
    if (item.part === "article") articleIndexBySeriesId.set(item.seriesId, index);
  }

  const remainingForPickableSec = broadcastEndTime
    ? computeRemainingForPickableSec({ broadcastStartTime, broadcastEndTime, preContentSec, fixedItemsSec, continuousActualSec, liveAuthoredSec })
    : null;

  for (const { index, item } of pendingPickable) {
    const entry = resolved.find((r) => r.index === index);
    if (!entry || entry.kind !== "pickable") continue;
    const candidates = remainingForPickableSec != null
      ? await getBestFitCandidates(prisma, item.seriesId, remainingForPickableSec, 5, dayId)
      : [];
    if (entry.assignedLessonId) {
      const matches = (c: PickableCandidate) => c.lesson.id === entry.assignedLessonId && (c.part?.id ?? null) === entry.assignedPartId;
      const alreadyIncluded = candidates.some(matches);
      if (!alreadyIncluded) {
        const assignedLesson = await prisma.lesson.findUnique({ where: { id: entry.assignedLessonId } });
        if (assignedLesson) {
          const assignedPart = entry.assignedPartId ? await prisma.lessonPart.findUnique({ where: { id: entry.assignedPartId } }) : null;
          const range = assignedPart && assignedPart.startTimecode && assignedPart.endTimecode
            ? timecodeToSeconds(assignedPart.endTimecode) - timecodeToSeconds(assignedPart.startTimecode)
            : null;
          const totalSec = (range ?? assignedLesson.videoDurationSec ?? 0) + (assignedPart ? 0 : (assignedLesson.articleReadingSec ?? 0));
          candidates.unshift({ lesson: assignedLesson, part: assignedPart, totalSec, diffSec: totalSec - (remainingForPickableSec ?? 0) });
        }
      } else {
        // Bubble the assigned one to the front even if the ranking already found it further down.
        candidates.sort((a, b) => (matches(a) ? -1 : matches(b) ? 1 : 0));
      }
    }
    entry.candidates = candidates;
  }

  return { resolved, remainingForPickableSec, liveInWindow };
}

function lessonEffectiveRange(lesson: { startTimecode: string | null; endTimecode: string | null; videoDurationSec: number | null }) {
  if (lesson.startTimecode && lesson.endTimecode) {
    return { startSec: timecodeToSeconds(lesson.startTimecode), endSec: timecodeToSeconds(lesson.endTimecode) };
  }
  return { startSec: 0, endSec: lesson.videoDurationSec ?? 0 };
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { dayId, clearExisting = false, dryRun = false, resolutions = {}, skipItemIndexes = [], seriesOverrides = {} } = await req.json();
  const skipSet = new Set<number>(Array.isArray(skipItemIndexes) ? skipItemIndexes : []);

  const rows = await prisma.$queryRaw<{ dayTemplate: string; broadcastStartTime: string; broadcastEndTime: string | null }[]>`
    SELECT dayTemplate, broadcastStartTime, broadcastEndTime FROM "LineupRuleSet" WHERE id = ${id}
  `;
  if (!rows[0]) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { dayTemplate, broadcastStartTime, broadcastEndTime } = rows[0];

  const day = await prisma.lineupDay.findUnique({ where: { id: dayId }, select: { dayOfWeek: true, lineup: { select: { weekStart: true } } } });
  const targetDate = day ? dayDate(day.lineup.weekStart, day.dayOfWeek) : null;

  let templateSlots: TemplateSlot[];
  let templateStartIndex: number | null = null;
  let templateCutoffIndex: number | null = null;
  try {
    const parsed = JSON.parse(dayTemplate);
    if (Array.isArray(parsed)) {
      templateSlots = parsed;
    } else {
      templateSlots = parsed?.slots ?? [];
      templateStartIndex = parsed?.contentStartIndex ?? null;
      templateCutoffIndex = parsed?.contentCutoffIndex ?? null;
    }
  } catch {
    return NextResponse.json({ error: "Invalid template" }, { status: 500 });
  }

  // A replacement series (planning) fills a template item written for another series: resolve the
  // item by the series that really plays, so its kind (continuous/pickable), budget and article follow it.
  const overrides = (seriesOverrides ?? {}) as Record<string, string>;
  templateSlots = templateSlots.map((s, i) => {
    const sid = overrides[String(i)];
    return sid && isV2(s) && s.kind === "dynamic" && s.contentType === "lesson" ? { ...s, seriesId: sid } : s;
  });

  const { resolved, remainingForPickableSec, liveInWindow } = await resolveAll(
    templateSlots, broadcastStartTime, broadcastEndTime, templateStartIndex, templateCutoffIndex, targetDate, dayId, skipSet
  );

  if (dryRun) {
    // Serialize just what the preview UI needs - avoid shipping full Lesson/Prisma rows.
    const preview = await Promise.all(resolved.map(async (r) => {
      if (r.kind === "fixed" || r.kind === "legacy") {
        return { index: r.index, kind: r.kind, slotType: r.slotType, durationSec: r.durationSec, partNumber: r.partNumber };
      }
      if (r.kind === "live") return { index: r.index, kind: r.kind, slotType: r.slotType, durationSec: r.durationSec, label: r.label, lineupLink: r.lineupLink };
      if (r.kind === "continuous") {
        if (!r.next) return { index: r.index, kind: r.kind, seriesId: r.seriesId, next: null };
        const startSec = r.next.part ? r.next.resumeFromSec : lessonEffectiveRange(r.next.lesson).startSec;
        return {
          index: r.index, kind: r.kind, seriesId: r.seriesId,
          next: {
            lessonId: r.next.lesson.id, sourceRef: r.next.lesson.sourceRef,
            partNumber: r.next.part?.partNumber ?? null,
            recordingDate: r.next.lesson.recordingDate?.toISOString().slice(0, 10) ?? null,
            resumeFromSec: r.next.resumeFromSec, alreadyReadArticle: r.next.alreadyReadArticle,
            startSec, endSec: r.next.endSec, partDurationSec: Math.max(0, r.next.endSec - r.next.resumeFromSec),
          },
        };
      }
      if (r.kind === "pickable-linked") {
        return { index: r.index, kind: r.kind, seriesId: r.seriesId, linkedIndex: r.linkedIndex };
      }
      // pickable
      return {
        index: r.index, kind: r.kind, seriesId: r.seriesId, part: r.part, assignedLessonId: r.assignedLessonId, assignedPartId: r.assignedPartId,
        candidates: r.candidates.map((c) => ({
          lessonId: c.lesson.id, partId: c.part?.id ?? null, partNumber: c.part?.partNumber ?? null, sourceRef: c.lesson.sourceRef,
          videoDurationSec: c.lesson.videoDurationSec, articleReadingSec: c.lesson.articleReadingSec,
          recordingDate: c.lesson.recordingDate?.toISOString().slice(0, 10) ?? null,
          totalSec: c.totalSec, diffSec: c.diffSec,
        })),
      };
    }));
    return NextResponse.json({ preview, remainingForPickableSec, liveInWindow });
  }

  // ─── Commit ────────────────────────────────────────────────────────────────
  if (clearExisting) {
    await prisma.lineupSlot.deleteMany({ where: { dayId } });
  }
  await prisma.lineupDay.update({ where: { id: dayId }, data: { broadcastStartTime } });
  if (broadcastEndTime !== undefined) {
    await prisma.$executeRaw`UPDATE "LineupDay" SET "broadcastEndTime" = ${broadcastEndTime} WHERE id = ${dayId}`;
  }

  const maxSlot = await prisma.lineupSlot.findFirst({ where: { dayId }, orderBy: { sortOrder: "desc" }, select: { sortOrder: true } });
  const insertOffset = (maxSlot?.sortOrder ?? -1) + 1;
  let sortOrder = insertOffset;
  // narrator slots that existed before this apply keep their (possibly hand-edited) text
  const preexistingIds = new Set((await prisma.lineupSlot.findMany({ where: { dayId }, select: { id: true } })).map((s) => s.id));
  let created = 0;

  // Once the human's pickable choice(s) are known, whatever's left over (the chosen lesson rarely
  // lands exactly on the target) gets absorbed into the day's live segment(s) instead of just
  // being left as unaccounted slack - a facilitated discussion can genuinely run a bit longer or
  // shorter, unlike a fixed pre-recorded lesson.
  let totalSlackSec = 0;
  if (remainingForPickableSec != null) {
    for (const r of resolved) {
      if (r.kind !== "pickable") continue;
      const chosenId = resolutions[r.index]?.lessonId;
      if (!chosenId) continue;
      const chosenPartId: string | null = resolutions[r.index]?.lessonPartId ?? null;
      // Reuse the already part-aware totalSec computed for this exact choice during resolveAll
      // (a part's cut, not the whole lesson) rather than re-deriving from raw lesson fields.
      const matchedCandidate = r.candidates.find((c) => c.lesson.id === chosenId && (c.part?.id ?? null) === chosenPartId);
      let totalSec: number;
      if (matchedCandidate) {
        totalSec = matchedCandidate.totalSec;
      } else {
        const lesson = await prisma.lesson.findUnique({ where: { id: chosenId }, select: { videoDurationSec: true, articleReadingSec: true } });
        if (!lesson) continue;
        totalSec = (lesson.videoDurationSec ?? 0) + (lesson.articleReadingSec ?? 0);
      }
      totalSlackSec += remainingForPickableSec - totalSec;
    }
  }
  const liveAdjustments = distributeSlack(liveInWindow, totalSlackSec);

  // Mirrors DaySlotTable's isChild/prevTopLevelId convention: a "nested" item's slot(s) attach
  // under the nearest preceding non-nested, non-part_header slot, resolved by position (the
  // template has no slot ids yet) rather than by an explicit index reference.
  let prevTopLevelSlotId: string | null = null;
  function noteTopLevel(slotId: string, slotType: string, nested: boolean) {
    if (!nested && slotType !== "part_header") prevTopLevelSlotId = slotId;
  }

  for (const r of resolved) {
    const item = templateSlots[r.index];
    const nested = isV2(item) ? !!item.nested : false;
    const partType = isV2(item) ? (item.partType ?? null) : null;

    if (r.kind === "legacy" && !isV2(item)) {
      const isPlaceholder = item.type === "lesson" || item.type === "article";
      if (item.componentId) {
        const component = await prisma.lineupComponent.findUnique({ where: { id: item.componentId } });
        if (component) {
          const slot = await prisma.lineupSlot.create({
            data: {
              dayId, slotType: component.slotType, componentId: component.id,
              label: component.defaultLabel, durationSec: component.defaultDurationSec,
              narratorScript: component.defaultNarratorScript, lineupLink: component.defaultLineupLink,
              slidesLink: component.defaultSlidesLink, transitionType: component.defaultTransitionType,
              mediaCode: component.defaultMediaCode, language: component.defaultLanguage,
              hasSubtitles: component.defaultHasSubtitles, hasWorkshopQuestions: component.defaultHasWorkshopQuestions,
              notes: component.defaultNotes, partNumber: component.defaultPartNumber, sortOrder,
              parentSlotId: nested ? prevTopLevelSlotId : null, partType,
            },
          });
          noteTopLevel(slot.id, slot.slotType, nested);
          sortOrder++; created++;
          continue;
        }
      }
      const slotType = item.type === "article" ? "article_reading" : item.type === "lesson" ? (item.slotType ?? "recorded_lesson") : (item.slotType ?? "narrator_announcement");
      const slot = await prisma.lineupSlot.create({
        data: {
          dayId, slotType, label: item.label ?? null,
          durationSec: isPlaceholder ? null : (item.durationSec ?? null),
          startTimecode: isPlaceholder ? null : (item.startTimecode ?? null),
          endTimecode: isPlaceholder ? null : (item.endTimecode ?? null),
          partNumber: item.partNumber ?? null, narratorScript: item.narratorScript ?? null,
          transitionType: item.transitionType ?? null, mediaCode: item.mediaCode ?? null,
          language: item.language ?? null, hasSubtitles: item.hasSubtitles ?? false,
          hasWorkshopQuestions: item.hasWorkshopQuestions ?? false, notes: item.notes ?? null, sortOrder,
          parentSlotId: nested ? prevTopLevelSlotId : null, partType,
        },
      });
      noteTopLevel(slot.id, slot.slotType, nested);
      sortOrder++; created++;
      continue;
    }

    if (r.kind === "fixed" && isV2(item) && item.kind === "fixed") {
      if (item.componentId) {
        const component = await prisma.lineupComponent.findUnique({ where: { id: item.componentId } });
        if (component) {
          const slot = await prisma.lineupSlot.create({
            data: {
              dayId, slotType: component.slotType, componentId: component.id,
              label: component.defaultLabel, durationSec: component.defaultDurationSec,
              narratorScript: component.defaultNarratorScript, lineupLink: component.defaultLineupLink,
              slidesLink: component.defaultSlidesLink, transitionType: component.defaultTransitionType,
              mediaCode: component.defaultMediaCode, language: component.defaultLanguage,
              hasSubtitles: component.defaultHasSubtitles, hasWorkshopQuestions: component.defaultHasWorkshopQuestions,
              notes: component.defaultNotes, partNumber: component.defaultPartNumber, sortOrder,
              parentSlotId: nested ? prevTopLevelSlotId : null, partType,
            },
          });
          noteTopLevel(slot.id, slot.slotType, nested);
          sortOrder++; created++;
          continue;
        }
      }
      const slot = await prisma.lineupSlot.create({
        data: {
          dayId, slotType: item.slotType, label: item.label ?? null, durationSec: item.durationSec ?? null,
          startTimecode: item.startTimecode ?? null, endTimecode: item.endTimecode ?? null,
          partNumber: item.partNumber ?? null, narratorScript: item.narratorScript ?? null,
          transitionType: item.transitionType ?? null, mediaCode: item.mediaCode ?? null,
          language: item.language ?? null, hasSubtitles: item.hasSubtitles ?? false,
          hasWorkshopQuestions: item.hasWorkshopQuestions ?? false, notes: item.notes ?? null, sortOrder,
          parentSlotId: nested ? prevTopLevelSlotId : null, partType,
        },
      });
      noteTopLevel(slot.id, slot.slotType, nested);
      sortOrder++; created++;
      continue;
    }

    if (r.kind === "live") {
      const durationSec = liveAdjustments.get(r.index) ?? r.durationSec;
      const slot = await prisma.lineupSlot.create({
        data: {
          dayId, slotType: r.slotType, label: r.label ?? null, durationSec: Math.round(durationSec),
          lineupLink: r.lineupLink, sortOrder, parentSlotId: nested ? prevTopLevelSlotId : null, partType,
        },
      });
      noteTopLevel(slot.id, slot.slotType, nested);
      sortOrder++; created++;
      continue;
    }

    if (r.kind === "continuous") {
      const next = r.next;
      const overrideLessonId: string | undefined = resolutions[r.index]?.lessonId;
      const overridePartId: string | null = resolutions[r.index]?.lessonPartId ?? null;
      const chosenId = overrideLessonId ?? next?.lesson.id;
      if (!chosenId) continue; // series exhausted, no override given - nothing to schedule

      let lesson: Lesson;
      let part: LessonPart | null;
      let resumeFromSec: number;
      let endSec: number;
      if (overrideLessonId) {
        // Human override: re-resolve fresh (rather than trust `next`, computed before this
        // specific override was known) so a part-aware range is used when the override targets
        // a specific part.
        const overridden = await prisma.lesson.findUnique({ where: { id: overrideLessonId }, include: { parts: true } });
        if (!overridden) continue;
        lesson = overridden;
        part = overridePartId ? (overridden.parts.find((p) => p.id === overridePartId) ?? null) : null;
        if (part && part.startTimecode && part.endTimecode) {
          resumeFromSec = timecodeToSeconds(part.startTimecode);
          endSec = timecodeToSeconds(part.endTimecode);
        } else if (resolutions[r.index]?.startSec != null && resolutions[r.index]?.endSec != null) {
          // the planner's exact range (resumes a partly aired lesson instead of replaying it)
          resumeFromSec = resolutions[r.index].startSec;
          endSec = resolutions[r.index].endSec;
        } else {
          ({ startSec: resumeFromSec, endSec } = lessonEffectiveRange(overridden));
        }
      } else if (next) {
        lesson = next.lesson;
        part = next.part;
        resumeFromSec = next.resumeFromSec;
        endSec = next.endSec;
      } else {
        continue;
      }

      const { startSec: lessonStart } = lessonEffectiveRange(lesson);
      // A part always needs its own explicit timecodes on the slot — falling back to the
      // lesson's own (unset, for a multi-part lesson) fields would wrongly span the whole video.
      const needsOverride = part != null || resumeFromSec > lessonStart;
      const words = await resolveLessonWords(prisma, lesson.id, part?.id ?? null);
      const slot = await prisma.lineupSlot.create({
        data: {
          dayId, slotType: "recorded_lesson", lessonId: lesson.id,
          lessonPartId: part?.id ?? null,
          startTimecode: needsOverride ? secondsToTimecode(resumeFromSec) : null,
          endTimecode: needsOverride ? secondsToTimecode(endSec) : null,
          openingWords: words.openingWords, closingWords: words.closingWords,
          sortOrder, parentSlotId: nested ? prevTopLevelSlotId : null, partType,
        },
      });
      noteTopLevel(slot.id, slot.slotType, nested);
      sortOrder++; created++;
      continue;
    }

    if (r.kind === "pickable") {
      // Either self-contained (no `part`) or the "article" half of a split pair - the "video"
      // half is a separate `pickable-linked` item (below) that reuses this same choice.
      const chosenId = resolutions[r.index]?.lessonId;
      if (!chosenId) continue; // human hasn't confirmed a candidate yet
      const chosenPartId: string | null = resolutions[r.index]?.lessonPartId ?? null;
      const lesson = await prisma.lesson.findUnique({ where: { id: chosenId } });
      if (!lesson) continue;
      const part = chosenPartId ? await prisma.lessonPart.findUnique({ where: { id: chosenPartId } }) : null;

      // The article is shared across a multi-part lesson's parts and only read once, alongside
      // whichever part airs first — not repeated for every later part of the same lesson.
      const articleAlreadyCovered = part
        ? (await prisma.lineupSlot.count({ where: { lessonId: lesson.id, lessonPartId: { not: part.id } } })) > 0
        : false;

      if (r.part !== "video" && lesson.articleReadingSec != null && !articleAlreadyCovered) {
        const slot = await prisma.lineupSlot.create({
          data: {
            dayId, slotType: "article_reading", lessonId: lesson.id,
            label: lesson.articleSourceRef ?? lesson.sourceRef,
            studyMaterialSourceId: lesson.articleSourceId, studyMaterialLink: lesson.articleSourceLink,
            durationSec: lesson.articleReadingSec, sortOrder,
            parentSlotId: nested ? prevTopLevelSlotId : null, partType,
          },
        });
        noteTopLevel(slot.id, slot.slotType, nested);
        sortOrder++; created++;
      }
      if (r.part !== "article") {
        const range = part && part.startTimecode && part.endTimecode
          ? { startSec: timecodeToSeconds(part.startTimecode), endSec: timecodeToSeconds(part.endTimecode) }
          : null;
        const words = await resolveLessonWords(prisma, lesson.id, part?.id ?? null);
        const slot = await prisma.lineupSlot.create({
          data: {
            dayId, slotType: "recorded_lesson", lessonId: lesson.id, lessonPartId: part?.id ?? null,
            startTimecode: range ? secondsToTimecode(range.startSec) : null,
            endTimecode: range ? secondsToTimecode(range.endSec) : null,
            openingWords: words.openingWords, closingWords: words.closingWords,
            sortOrder, parentSlotId: nested ? prevTopLevelSlotId : null, partType,
          },
        });
        noteTopLevel(slot.id, slot.slotType, nested);
        sortOrder++; created++;
      }
      continue;
    }

    if (r.kind === "pickable-linked") {
      const chosenId = resolutions[r.linkedIndex]?.lessonId;
      if (!chosenId) continue; // the article half hasn't been confirmed yet
      const chosenPartId: string | null = resolutions[r.linkedIndex]?.lessonPartId ?? null;
      const lesson = await prisma.lesson.findUnique({ where: { id: chosenId } });
      if (!lesson) continue;
      const part = chosenPartId ? await prisma.lessonPart.findUnique({ where: { id: chosenPartId } }) : null;
      const range = part && part.startTimecode && part.endTimecode
        ? { startSec: timecodeToSeconds(part.startTimecode), endSec: timecodeToSeconds(part.endTimecode) }
        : null;
      const words = await resolveLessonWords(prisma, lesson.id, part?.id ?? null);
      const slot = await prisma.lineupSlot.create({
        data: {
          dayId, slotType: "recorded_lesson", lessonId: lesson.id, lessonPartId: part?.id ?? null,
          startTimecode: range ? secondsToTimecode(range.startSec) : null,
          endTimecode: range ? secondsToTimecode(range.endSec) : null,
          openingWords: words.openingWords, closingWords: words.closingWords,
          sortOrder, parentSlotId: nested ? prevTopLevelSlotId : null, partType,
        },
      });
      noteTopLevel(slot.id, slot.slotType, nested);
      sortOrder++; created++;
      continue;
    }
  }

  // Skipped template items create no slot, so markers positioned after them shift left.
  const skippedBefore = (idx: number) => Array.from(skipSet).filter((i) => i < idx).length;
  const contentStartIndex = templateStartIndex != null ? insertOffset + templateStartIndex - skippedBefore(templateStartIndex) : null;
  const contentCutoffIndex = templateCutoffIndex != null ? insertOffset + templateCutoffIndex - skippedBefore(templateCutoffIndex) : null;
  if (contentStartIndex != null || contentCutoffIndex != null) {
    await prisma.$executeRaw`
      UPDATE "LineupDay"
      SET "contentStartIndex" = COALESCE(${contentStartIndex}, "contentStartIndex"),
          "contentCutoffIndex" = COALESCE(${contentCutoffIndex}, "contentCutoffIndex")
      WHERE id = ${dayId}
    `;
  }

  await adjustNarratorScripts(prisma, dayId, preexistingIds);
  await syncDayReviewSafe(dayId);
  return NextResponse.json({ created, contentStartIndex, contentCutoffIndex });
}
