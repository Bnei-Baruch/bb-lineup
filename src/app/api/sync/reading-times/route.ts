import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { fetchContentUnit, findDocxFileId, fetchDocHtml, extractSourceLink, lookupSourceById } from "@/lib/km-client";
import { countWords, stripHtml } from "@/lib/time";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const BUDGET_MS = 100_000;
const CONCURRENCY = 5;
const WPM = 77; // same rate as /api/km/source-wordcount

const sourceIdOf = (l: { articleSourceId: string | null; articleSourceLink: string | null }) =>
  l.articleSourceId ?? l.articleSourceLink?.match(/\/sources\/([A-Za-z0-9]+)/)?.[1] ?? null;

/**
 * Backfills the article reading time on lessons that have an article source but no reading time
 * (lessons imported before it was computed, or whose first attempt failed). The time comes from the
 * source's cached reading time, else from the KM docx word count (cached on the source for the next lesson).
 * Resumable: call again until remaining = 0 (or synced = 0: what is left has no readable docx).
 */
export async function POST() {
  const started = Date.now();

  // Lessons with no article source attached: KM links a lesson to its source (unit.sources), so attach it first.
  const unlinked = await prisma.lesson.findMany({
    where: { kmUid: { not: null }, articleSourceLink: null, OR: [{ articleReadingSec: null }, { articleReadingSec: 0 }] },
    select: { id: true, kmUid: true },
  });
  for (const l of unlinked) {
    if (Date.now() - started > BUDGET_MS / 2) break;
    try {
      const src = extractSourceLink((await fetchContentUnit((l.kmUid as string).replace(/-p\d+$/, ""))).sources);
      if (!src) continue; // topic lessons, conventions…: no article behind them
      const ref = (await lookupSourceById(src.id))?.title ?? "";
      await prisma.articleSource.upsert({ where: { id: src.id }, create: { id: src.id, ref, link: src.url }, update: {} });
      await prisma.lesson.update({ where: { id: l.id }, data: { articleSourceId: src.id, articleSourceLink: src.url, articleSourceRef: ref || undefined } });
    } catch { /* retried on the next call */ }
  }

  const where = { articleSourceLink: { contains: "/sources/" }, OR: [{ articleReadingSec: null }, { articleReadingSec: 0 }] };
  const lessons = await prisma.lesson.findMany({ where, select: { id: true, articleSourceId: true, articleSourceLink: true } });
  const bySource = new Map<string, string[]>();
  for (const l of lessons) {
    const sid = sourceIdOf(l);
    if (sid) bySource.set(sid, [...(bySource.get(sid) ?? []), l.id]);
  }
  const sources = Array.from(bySource.keys());
  let synced = 0, failed = 0, i = 0;

  async function one(sid: string) {
    const ids = bySource.get(sid)!;
    try {
      const cached = await prisma.articleSource.findUnique({ where: { id: sid }, select: { readingSec: true, wordCount: true } });
      let sec = cached?.readingSec ?? null, words = cached?.wordCount ?? null;
      if (!sec) {
        const unit = await fetchContentUnit(sid);
        const docx = findDocxFileId(unit.files ?? []);
        if (!docx) throw new Error("no docx");
        words = countWords(stripHtml(await fetchDocHtml(docx)));
        if (!words) throw new Error("empty");
        sec = Math.ceil(words / WPM) * 60;
        await prisma.articleSource.updateMany({ where: { id: sid }, data: { wordCount: words, readingSec: sec } });
      }
      await prisma.lesson.updateMany({
        where: { id: { in: ids } },
        data: { articleReadingSec: sec, articleReadingMin: Math.round(sec / 60), ...(words ? { articleWordCount: words } : {}) },
      });
      synced += ids.length;
    } catch {
      failed += ids.length;
    }
  }

  async function worker() {
    while (Date.now() - started < BUDGET_MS) {
      const sid = sources[i++];
      if (!sid) return;
      await one(sid);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  const remaining = await prisma.lesson.count({ where });
  return NextResponse.json({ total: lessons.length, synced, failed, remaining });
}
