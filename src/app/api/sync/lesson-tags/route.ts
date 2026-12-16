import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { fetchContentUnit } from "@/lib/km-client";
import { kmTagFields } from "@/lib/km-tags";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const BUDGET_MS = 100_000;
const CONCURRENCY = 6;

/**
 * Backfills KabbalaMedia tag ids on lessons that were imported before tags were saved
 * (kmTagsSyncedAt is null). Resumable: each call handles what it can in ~100s and reports how many
 * remain; call again until remaining = 0. Real KM uids only (synthetic "-pN" part ids are skipped:
 * they reuse their sibling's tags below).
 */
export async function POST(req: NextRequest) {
  const { force } = (await req.json().catch(() => ({}))) as { force?: boolean };
  const where = { kmUid: { not: null }, ...(force ? {} : { kmTagsSyncedAt: null }) };
  const total = await prisma.lesson.count({ where });
  const started = Date.now();
  let done = 0, failed = 0;

  while (Date.now() - started < BUDGET_MS) {
    const batch = await prisma.lesson.findMany({
      where: { ...where, ...(force ? { kmTagsSyncedAt: { lt: new Date(started) } } : {}) },
      select: { id: true, kmUid: true, tags: true },
      take: CONCURRENCY * 4,
    });
    if (batch.length === 0) break;
    for (let i = 0; i < batch.length; i += CONCURRENCY) {
      await Promise.all(batch.slice(i, i + CONCURRENCY).map(async (l) => {
        try {
          const uid = (l.kmUid as string).replace(/-p\d+$/, "");
          const unit = await fetchContentUnit(uid);
          await prisma.lesson.update({ where: { id: l.id }, data: await kmTagFields(unit) });
          done++;
        } catch {
          // stamp it anyway so one broken uid can't block the queue; kmTagIds stays null = unknown
          await prisma.lesson.update({ where: { id: l.id }, data: { kmTagsSyncedAt: new Date() } }).catch(() => {});
          failed++;
        }
      }));
      if (Date.now() - started >= BUDGET_MS) break;
    }
  }
  const remaining = await prisma.lesson.count({ where: { kmUid: { not: null }, kmTagsSyncedAt: null } });
  return NextResponse.json({ total, synced: done, failed, remaining });
}
