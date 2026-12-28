import { prisma } from "@/lib/prisma";
import { toWeekStart, parseWeekParam, DAY_NAMES, EN_DAY_NAMES, formatDate, dayDate, isoDay, timeOfDayLabel } from "@/lib/dates";
import { slotWithLessonInclude } from "@/lib/slot-includes";
import { fetchTemplates, templateLabel } from "@/lib/kli-client";
import { lessonOfSession } from "@/lib/message-rules";
import { dayMessages } from "@/lib/messages";
import { DayView } from "@/components/lineup/DayView";
import { SessionTabs } from "@/components/lineup/SessionTabs";
import { AdminOnly } from "@/components/providers/AdminOnly";
import { DayWithSlots } from "@/types";
import Link from "next/link";
import { buttonVariants } from "@/lib/button-variants";
import { ChevronRight, Pencil } from "lucide-react";

export const dynamic = "force-dynamic";

export default async function DayViewPage({
  params,
}: {
  params: Promise<{ weekStart: string; dayOfWeek: string; sessionIndex: string }>;
}) {
  const { weekStart, dayOfWeek: dowStr, sessionIndex: sessionIdxStr } = await params;
  const dow = parseInt(dowStr);
  const sessionIdx = parseInt(sessionIdxStr);
  const ws = toWeekStart(parseWeekParam(weekStart));

  // Find the specific session's LineupDay (sessionIndex column may not exist on older DBs)
  let dayId: string | undefined;
  try {
    const dayRows = await prisma.$queryRaw<{ id: string }[]>`
      SELECT ld.id FROM "LineupDay" ld
      JOIN "Lineup" l ON ld.lineupId = l.id
      WHERE l.weekStart = ${ws} AND ld.dayOfWeek = ${dow} AND ld.sessionIndex = ${sessionIdx}
      LIMIT 1
    `;
    dayId = dayRows[0]?.id;
  } catch {
    const dayRows = await prisma.$queryRaw<{ id: string }[]>`
      SELECT ld.id FROM "LineupDay" ld
      JOIN "Lineup" l ON ld.lineupId = l.id
      WHERE l.weekStart = ${ws} AND ld.dayOfWeek = ${dow}
      LIMIT 1
    `;
    dayId = dayRows[0]?.id;
  }

  if (!dayId) {
    return (
      <div className="p-6 text-center text-muted-foreground">
        <p>לא נמצא שיעור זה</p>
        <Link href={`/lineup/${weekStart}`} className="text-sm text-blue-600 hover:underline mt-2 block">
          חזרה לשבוע
        </Link>
      </div>
    );
  }

  // All sessions on the same day (e.g. a second lesson) — render as tabs if more than one
  let daySessions: { sessionIndex: number; sessionLabel: string | null }[] = [];
  try {
    daySessions = await prisma.$queryRaw<{ sessionIndex: number; sessionLabel: string | null }[]>`
      SELECT ld.sessionIndex, ld.sessionLabel FROM "LineupDay" ld
      JOIN "Lineup" l ON ld.lineupId = l.id
      WHERE l.weekStart = ${ws} AND ld.dayOfWeek = ${dow}
      ORDER BY ld.sessionIndex ASC
    `;
  } catch { /* sessionIndex column not migrated */ }

  const dayData = await prisma.lineupDay.findUnique({
    where: { id: dayId },
    include: {
      slots: {
        orderBy: { sortOrder: "asc" },
        include: slotWithLessonInclude,
      },
    },
  });

  if (!dayData) {
    return (
      <div className="p-6 text-center text-muted-foreground">
        <p>לא נמצא יום זה</p>
        <Link href={`/lineup/${weekStart}`} className="text-sm text-blue-600 hover:underline mt-2 block">
          חזרה לשבוע
        </Link>
      </div>
    );
  }

  // Enrich slots with article source volume/page
  const rawSlotLinks = await prisma.$queryRaw<{ id: string; studyMaterialLink: string | null; lessonId: string | null }[]>`
    SELECT id, studyMaterialLink, lessonId FROM "LineupSlot" WHERE "dayId" = ${dayId}
  `;
  const lessonIds = rawSlotLinks.map((r) => r.lessonId).filter(Boolean) as string[];
  const lessonSourceLinks = lessonIds.length > 0
    ? await prisma.lesson.findMany({
        where: { id: { in: lessonIds } },
        select: { id: true, articleSourceLink: true },
      })
    : [];
  const lessonSourceLinkMap = Object.fromEntries(lessonSourceLinks.map((r) => [r.id, r.articleSourceLink]));

  const slotSourceIdMap = Object.fromEntries(rawSlotLinks.map((r) => {
    const fromStudy = r.studyMaterialLink?.match(/\/sources\/([A-Za-z0-9_-]+)/)?.[1] ?? null;
    const lessonLink = r.lessonId ? lessonSourceLinkMap[r.lessonId] : null;
    const fromLesson = lessonLink?.match(/\/sources\/([A-Za-z0-9_-]+)/)?.[1] ?? null;
    return [r.id, fromStudy ?? fromLesson ?? null];
  }));
  const uniqueSourceIds = Array.from(new Set(Object.values(slotSourceIdMap).filter(Boolean))) as string[];
  const articleSources = uniqueSourceIds.length > 0
    ? await prisma.articleSource.findMany({
        where: { id: { in: uniqueSourceIds } },
        select: { id: true, bookVolume: true, bookPage: true },
      })
    : [];
  const articleSourceMap = Object.fromEntries(articleSources.map((s) => [s.id, { bookVolume: s.bookVolume, bookPage: s.bookPage }]));

  const templates = await fetchTemplates();

  let contentStartIndex: number | null = null;
  let contentCutoffIndex: number | null = null;
  let broadcastEndTime: string | null = null;
  let sessionLabel: string | null = null;
  try {
    const row = await prisma.$queryRaw<{
      contentStartIndex: number | null;
      contentCutoffIndex: number | null;
      broadcastEndTime: string | null;
      sessionLabel: string | null;
    }[]>`
      SELECT contentStartIndex, contentCutoffIndex, broadcastEndTime, sessionLabel FROM "LineupDay" WHERE id = ${dayId}
    `;
    contentStartIndex = row[0]?.contentStartIndex ?? null;
    contentCutoffIndex = row[0]?.contentCutoffIndex ?? null;
    broadcastEndTime = row[0]?.broadcastEndTime ?? null;
    sessionLabel = row[0]?.sessionLabel ?? null;
  } catch {
    try {
      const row = await prisma.$queryRaw<{ broadcastEndTime: string | null }[]>`
        SELECT broadcastEndTime FROM "LineupDay" WHERE id = ${dayId}
      `;
      broadcastEndTime = row[0]?.broadcastEndTime ?? null;
    } catch { /* ignore */ }
  }

  const date = dayDate(ws, dow);
  const sessionSuffix = sessionIdx > 0
    ? ` / ${sessionLabel ?? `שיעור ${sessionIdx + 1}`}`
    : "";
  const enSessionSuffix = sessionIdx > 0
    ? ` / ${sessionLabel ?? `Lesson ${sessionIdx + 1}`}`
    : "";
  const timeOfDay = timeOfDayLabel(dayData.broadcastStartTime);
  const dayLabel = `ליינאפ שיעור ${timeOfDay.he} — ${DAY_NAMES[dow]}, ${formatDate(date)}${sessionSuffix}`;
  const enDayLabel = `${timeOfDay.en} Lesson Lineup — ${EN_DAY_NAMES[dow]}, ${formatDate(date)}${enSessionSuffix}`;

  // The closing messages of this session's lesson. The lineup must open even if they can't be read.
  const messagesLesson = lessonOfSession(sessionIdx, dayData.broadcastStartTime);
  const messagesDate = messagesLesson ? isoDay(date) : null;
  const messages = messagesDate && messagesLesson
    ? await dayMessages(messagesDate, messagesLesson).catch((e) => { console.error("[messages]", e); return []; })
    : [];

  const serialized: DayWithSlots = JSON.parse(JSON.stringify({
    ...dayData,
    sessionIndex: sessionIdx,
    sessionLabel,
    contentStartIndex,
    contentCutoffIndex,
    broadcastEndTime,
    slots: dayData.slots.map((s) => {
      const srcId = slotSourceIdMap[s.id] ?? null;
      return {
        ...s,
        studyMaterialSource: srcId ? (articleSourceMap[srcId] ?? null) : null,
        lesson: s.lesson
          ? { ...s.lesson, recordingDate: s.lesson.recordingDate?.toISOString().slice(0, 10) ?? null }
          : null,
        partTypeLabel: templateLabel(templates, s.partType),
      };
    }),
  }));

  return (
    <div className="p-4 space-y-4 min-h-screen">
      <div className="flex items-center justify-between print:hidden">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Link href={`/lineup/${weekStart}`} className="hover:text-foreground transition-colors">
            <span>שבוע</span> <span className="text-xs text-muted-foreground/70">Week</span> {formatDate(ws)}
          </Link>
          <ChevronRight className="h-4 w-4 rotate-180" />
          <span className="text-foreground font-medium">
            {DAY_NAMES[dow]} <span className="text-muted-foreground font-normal text-xs">{EN_DAY_NAMES[dow]}</span>{sessionSuffix}
          </span>
        </div>
        <div className="flex items-center gap-3">
          <SessionTabs weekStart={weekStart} dow={dow} sessions={daySessions} currentIndex={sessionIdx} />
          <AdminOnly>
            <Link
              href={`/lineup/${weekStart}/day/${dow}/${sessionIdx}/edit`}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <Pencil className="me-2 h-4 w-4" />
              עריכה
            </Link>
          </AdminOnly>
        </div>
      </div>

      <DayView day={serialized} dayLabel={dayLabel} enDayLabel={enDayLabel} contentStartIndex={contentStartIndex} contentCutoffIndex={contentCutoffIndex} messagesDate={messagesDate} messagesLesson={messagesLesson} messages={messages} />
    </div>
  );
}
