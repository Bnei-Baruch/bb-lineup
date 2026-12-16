import type { PrismaClient } from "@prisma/client";

/** Token a template's narrator text can contain; apply-day replaces it with the generated message. */
export const ARTICLE_INTRO_TOKEN = "{{ARTICLE_INTRO}}";

const VOLUME_LETTERS = ["", "א'", "ב'", "ג'", "ד'", "ה'", "ו'", "ז'", "ח'", "ט'", "י'"];

export interface IntroLesson {
  sourceRef: string | null;
  articleSourceRef: string | null;
  recordingDate: Date | null;
  articleReadingSec: number | null;
  articleSource?: { bookSeries: string | null; bookVolume: number | null; bookPage: number | null } | null;
}

function fmtDate(d: Date) {
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${dd}.${mm}.${d.getUTCFullYear()}`;
}

/** `רב"ש א', עמ' 444. מאמר "שם המאמר"` → { page: 444, title: "שם המאמר" } */
export function parseSourceRef(ref: string | null) {
  if (!ref) return { page: null as number | null, title: null as string | null };
  const page = /עמ['׳]\s*(\d+)/.exec(ref)?.[1];
  const m = /מאמר\s+(.+)$/.exec(ref);
  const title = m ? m[1].trim().replace(/^["“”״]+|["“”״]+$/g, "").replace(/["“”]{2,}/g, '"').trim() : null;
  return { page: page ? Number(page) : null, title: title || null };
}

/**
 * The narrator message read before an article: lesson date, article title, book/volume/page and the
 * reading time. Returns null when the lesson has no article to read.
 */
export function buildArticleIntro(l: IntroLesson, opts: { part?: number } = {}): string | null {
  if (l.articleReadingSec == null || l.articleReadingSec <= 0) return null;
  const a = parseSourceRef(l.sourceRef);
  const b = parseSourceRef(l.articleSourceRef);
  // `מאמר "…"` in either reference; otherwise the last segment of the source path
  // ("ברוך שלום הלוי אשלג | מאמרים | פורים, שהמצוה עד דלא ידע"); otherwise the title is omitted.
  const pathTitle = l.articleSourceRef?.includes(" | ") ? l.articleSourceRef.split(" | ").pop()?.trim() || null : null;
  const parsed = { page: a.page ?? b.page, title: a.title ?? b.title ?? pathTitle };
  const src = l.articleSource;
  const page = src?.bookPage ?? parsed.page;
  const parts: string[] = [];
  parts.push(`בחלק ${opts.part === 2 ? "השני" : "הראשון"} נלמד שיעור של הרב${l.recordingDate ? ` מתאריך ${fmtDate(l.recordingDate)}` : ""}${parsed.title ? `, השיעור מבוסס על מאמר "${parsed.title}"` : ""}.`);
  if (src?.bookSeries === "rabash" && src.bookVolume && VOLUME_LETTERS[src.bookVolume] && page) {
    parts.push(`בספר כתבי רב״ש, כרך ${VOLUME_LETTERS[src.bookVolume]}, עמ׳ ${page}.`);
  }
  const minutes = Math.max(1, Math.round(l.articleReadingSec / 60));
  parts.push(`נקרא יחד את המאמר בעשירייה.\nלרשותנו ${minutes} דקות.`);
  return `שלום,\n${parts.join(" ").replace(/\. נקרא/, ". נקרא")}\nבבקשה.`;
}

export const INTRO_LESSON_SELECT = {
  sourceRef: true, articleSourceRef: true, recordingDate: true, articleReadingSec: true,
  articleSource: { select: { bookSeries: true, bookVolume: true, bookPage: true } },
} as const;

export const NEXT_DATE_TOKEN = "{{NEXT_DATE}}";
const NARRATOR_TYPES = ["narrator_read", "narrator_announcement"];

/**
 * Adjusts a narrator script to the content slot that follows it:
 *  - before an article reading: the article intro (date, title, book/page, reading minutes)
 *  - before a recorded lesson: "נעבור לשיעור מתאריך" gets that lesson's recording date
 *  - {{ARTICLE_INTRO}} / {{NEXT_DATE}} tokens are always resolved (blank when there is no next slot)
 * Returns null when nothing applies, so the script stays exactly as the component/template wrote it.
 */
export function adjustScriptToNext(
  script: string,
  next: { slotType: string; lesson: IntroLesson | null } | null
): string | null {
  const lesson = next?.lesson ?? null;
  const intro = next?.slotType === "article_reading" && lesson ? buildArticleIntro(lesson) : null;
  const date = lesson?.recordingDate ? fmtDate(lesson.recordingDate) : "";
  let out = script;
  if (out.includes(ARTICLE_INTRO_TOKEN)) out = out.replace(ARTICLE_INTRO_TOKEN, intro ?? "");
  else if (intro && out.includes("נקרא יחד את המאמר")) out = intro;
  if (out.includes(NEXT_DATE_TOKEN)) out = out.replace(NEXT_DATE_TOKEN, date);
  else if (date && next?.slotType === "recorded_lesson") {
    out = out.replace(/(נעבור לשיעור מתאריך)[ \t]*(\d{2}\.\d{2}\.\d{4})?/, `$1 ${date}`);
  }
  out = out.trim();
  return out === script.trim() ? null : out;
}

/** The first article_reading / recorded_lesson after `sortOrder` in the same day. */
export async function nextContentSlot(prisma: PrismaClient, dayId: string, sortOrder: number) {
  const slot = await prisma.lineupSlot.findFirst({
    where: { dayId, parentSlotId: null, slotType: { in: ["article_reading", "recorded_lesson"] }, lessonId: { not: null }, sortOrder: { gt: sortOrder } },
    orderBy: { sortOrder: "asc" },
    select: { slotType: true, lessonId: true },
  });
  if (!slot) return null;
  const lesson = await prisma.lesson.findUnique({ where: { id: slot.lessonId! }, select: INTRO_LESSON_SELECT });
  return { slotType: slot.slotType, lesson };
}

/** Runs adjustScriptToNext over every narrator slot of a day (after apply-day created them). */
export async function adjustNarratorScripts(prisma: PrismaClient, dayId: string, skipSlotIds: ReadonlySet<string> = new Set()): Promise<number> {
  const slots = await prisma.lineupSlot.findMany({
    // slots that were already in the day (maybe hand-edited) are left alone
    where: { dayId, parentSlotId: null, slotType: { in: NARRATOR_TYPES }, id: { notIn: Array.from(skipSlotIds) } },
    orderBy: { sortOrder: "asc" },
    select: { id: true, sortOrder: true, narratorScript: true },
  });
  let n = 0;
  for (const s of slots) {
    if (!s.narratorScript) continue;
    const adjusted = adjustScriptToNext(s.narratorScript, await nextContentSlot(prisma, dayId, s.sortOrder));
    if (adjusted == null) continue;
    await prisma.lineupSlot.update({ where: { id: s.id }, data: { narratorScript: adjusted || null } });
    n++;
  }
  return n;
}
