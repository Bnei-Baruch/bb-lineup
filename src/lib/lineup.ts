import { PrismaClient } from "@prisma/client";
import { toWeekStart } from "@/lib/dates";
import { resolveLessonWords } from "@/lib/lesson-words";

/** Finds the Lineup for a week, creating it (with its 7 LineupDay rows) if missing. */
export async function ensureLineup(prisma: PrismaClient, weekStart: Date): Promise<{ id: string; created: boolean }> {
  const ws = toWeekStart(weekStart);
  const existing = await prisma.lineup.findUnique({ where: { weekStart: ws }, select: { id: true } });
  if (existing) return { id: existing.id, created: false };
  const lineup = await prisma.lineup.create({
    data: { weekStart: ws, days: { create: Array.from({ length: 7 }, (_, i) => ({ dayOfWeek: i })) } },
    select: { id: true },
  });
  return { id: lineup.id, created: true };
}

/**
 * Appends a whole lesson to a day: its article reading (when it has one) and the recording, the
 * same slot shapes apply-day creates for a pickable lesson. Returns how many slots were created.
 */
export async function createLessonSlots(prisma: PrismaClient, dayId: string, lessonId: string, startSortOrder: number): Promise<number> {
  const lesson = await prisma.lesson.findUnique({ where: { id: lessonId } });
  if (!lesson) return 0;
  let sortOrder = startSortOrder;
  let created = 0;
  if (lesson.articleReadingSec != null) {
    await prisma.lineupSlot.create({
      data: {
        dayId, slotType: "article_reading", lessonId: lesson.id,
        label: lesson.articleSourceRef ?? lesson.sourceRef,
        studyMaterialSourceId: lesson.articleSourceId, studyMaterialLink: lesson.articleSourceLink,
        durationSec: lesson.articleReadingSec, sortOrder: sortOrder++,
      },
    });
    created++;
  }
  const words = await resolveLessonWords(prisma, lesson.id, null);
  await prisma.lineupSlot.create({
    data: { dayId, slotType: "recorded_lesson", lessonId: lesson.id, openingWords: words.openingWords, closingWords: words.closingWords, sortOrder: sortOrder++ },
  });
  return created + 1;
}
