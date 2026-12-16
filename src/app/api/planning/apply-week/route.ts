import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { buildPlan, DayPlan, MainPart } from "@/lib/planning";
import { addDays, isoDay, parseWeekParam, todayInIsrael, toWeekStart } from "@/lib/dates";
import { createLessonSlots, ensureLineup } from "@/lib/lineup";
import { applySongSheet, parseSongSheet, sheetCsvUrl } from "@/lib/songs-sheet";
import { POST as applyDay } from "@/app/api/lineup-rules/[id]/apply-day/route";

export const dynamic = "force-dynamic";

type Action = "past" | "exists" | "placeholder" | "apply" | "nothing" | "error";

interface DayResult {
  date: string;
  dow: number;
  action: Action;
  /** what the day will contain (dry run) / now contains (commit) */
  summary: string[];
  /** the main parts the day will contain, for display */
  parts: MainPart[];
  warnings: string[];
  created?: number;
}

function eventTitle(e: DayPlan["events"][number]) {
  return e.titleHe || e.titleEn || "אירוע";
}

/**
 * Turns the plan for one week into a real lineup. Never overwrites: a day that already has slots
 * is skipped. Holiday/convention days get a single titled placeholder slot; regular days run the
 * rule-set template(s) via apply-day with the planned lessons as `resolutions`.
 */
export async function POST(req: NextRequest) {
  const body = await req.json();
  if (typeof body.weekStart !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.weekStart)) {
    return NextResponse.json({ error: "weekStart (YYYY-MM-DD) required" }, { status: 400 });
  }
  const dryRun = body.dryRun !== false; // dry-run unless explicitly committed
  const ws = toWeekStart(parseWeekParam(body.weekStart));
  const today = todayInIsrael();
  const plan = await buildPlan(prisma, ws, addDays(ws, 6));

  // Real day rows (only exist once the week's lineup does).
  const existingLineup = await prisma.lineup.findUnique({ where: { weekStart: ws }, select: { id: true } });
  const dayRows = existingLineup
    ? await prisma.lineupDay.findMany({ where: { lineupId: existingLineup.id }, select: { id: true, dayOfWeek: true, sessionIndex: true, sessionLabel: true, _count: { select: { slots: true } } } })
    : [];
  const slotCount = (dow: number) => dayRows.filter((d) => d.dayOfWeek === dow).reduce((n, d) => n + d._count.slots, 0);

  const results: DayResult[] = [];
  let lineupId = existingLineup?.id ?? null;
  const getLineupId = async () => {
    if (!lineupId) lineupId = (await ensureLineup(prisma, ws)).id;
    return lineupId;
  };
  async function getDayId(dow: number, sessionIndex: number, label: string | null): Promise<string> {
    const lid = await getLineupId();
    let row = await prisma.lineupDay.findFirst({ where: { lineupId: lid, dayOfWeek: dow, sessionIndex }, select: { id: true } });
    if (!row) {
      const id = crypto.randomUUID();
      await prisma.$executeRaw`
        INSERT INTO "LineupDay" (id, lineupId, dayOfWeek, sessionIndex, sessionLabel, notes, broadcastStartTime, broadcastEndTime, contentCutoffIndex)
        VALUES (${id}, ${lid}, ${dow}, ${sessionIndex}, ${label}, NULL, NULL, NULL, NULL)
      `;
      row = { id };
    } else if (label) {
      await prisma.$executeRaw`UPDATE "LineupDay" SET "sessionLabel" = COALESCE("sessionLabel", ${label}) WHERE id = ${row.id}`;
    }
    return row.id;
  }

  for (const day of plan.days) {
    const r: DayResult = { date: day.date, dow: day.dow, action: "nothing", summary: [], parts: [], warnings: [] };
    results.push(r);
    // days this iteration filled (they were empty before): undone if anything fails, so a re-run can finish the day
    const touched: string[] = [];
    try {
      if (new Date(day.date + "T00:00:00.000Z") < today) { r.action = "past"; continue; }
      if (slotCount(day.dow) > 0 || day.source === "lineup") {
        r.action = "exists";
        r.summary = day.sessions.flatMap((s) => s.parts.map((p) => p.label));
        continue;
      }

      if (day.regular === "skip" && day.events.length > 0) {
        r.action = "placeholder";
        const titles = Array.from(new Set(day.events.filter((e) => e.regularMode === "skip").map(eventTitle)));
        const label = titles.join(" · ");
        const notes = day.entries.map((e) => e.label ?? e.notes).filter(Boolean).join("\n") || null;
        r.summary = [label, ...(notes ? [notes] : [])];
        // holiday lessons a person pinned for this day (suggested from KM holiday tags)
        const holidayLessonIds = day.entries.filter((e) => e.kind === "holiday" && e.lessonId).map((e) => e.lessonId as string);
        r.parts = day.sessions.flatMap((s) => s.parts);
        if (!dryRun) {
          const dayId = await getDayId(day.dow, 0, null);
          touched.push(dayId);
          await prisma.lineupSlot.create({ data: { dayId, slotType: "holiday_study", label, holidayTag: label, notes, sortOrder: 0 } });
          let created = 1;
          let order = 1;
          for (const lessonId of holidayLessonIds) {
            const n = await createLessonSlots(prisma, dayId, lessonId, order);
            order += n;
            created += n;
          }
          r.created = created;
        }
        continue;
      }

      const sessions = day.applySessions ?? [];
      if (sessions.length === 0) { r.action = "nothing"; continue; }
      r.action = "apply";
      r.summary = day.sessions.flatMap((s) => s.parts.map((p) => p.label));
      r.parts = day.sessions.flatMap((s) => s.parts);
      r.warnings.push(...day.warnings);
      for (const s of sessions) {
        if (s.skipItemIndexes.length > 0) {
          const why = s.skipNotes.length > 0 ? s.skipNotes.join("; ") : "סדרה לא פעילה";
          r.warnings.push(`${s.name}: לא נוצר פריט — ${why}. הקריין והסדנה סביבו נשארו מהתבנית, כדאי לבדוק`);
        }
      }
      if (dryRun) continue;

      let created = 0;
      for (const s of sessions) {
        const dayId = await getDayId(day.dow, s.sessionIndex, sessions.length > 1 ? s.name : null);
        touched.push(dayId);
        const res = await applyDay(
          new NextRequest("http://internal/apply-day", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ dayId, clearExisting: false, dryRun: false, resolutions: s.resolutions, seriesOverrides: s.seriesOverrides, skipItemIndexes: s.skipItemIndexes }),
          }),
          { params: Promise.resolve({ id: s.ruleSetId }) }
        );
        if (!res.ok) throw new Error(`apply-day failed for ${s.name}: ${res.status}`);
        created += ((await res.json()) as { created?: number }).created ?? 0;
      }
      r.created = created;
    } catch (e) {
      r.action = "error";
      r.warnings.push(e instanceof Error ? e.message : "שגיאה");
      if (touched.length > 0) {
        try {
          // nested slots first (they point at their parent), then the rest
          await prisma.lineupSlot.deleteMany({ where: { dayId: { in: touched }, parentSlotId: { not: null } } });
          await prisma.lineupSlot.deleteMany({ where: { dayId: { in: touched } } });
          r.created = 0;
          r.warnings.push("היום לא נוצר במלואו ולכן בוטל; אפשר להחיל שוב");
        } catch {
          r.warnings.push("היום נוצר חלקית ולא ניתן היה לבטל אותו — יש לבדוק ידנית");
        }
      }
    }
  }

  // Songs from the monthly playlist sheet (SONGS_SHEET_URL), only for days this apply just created.
  let songs: { updated: number; note: string | null } | null = null;
  const sheetUrl = process.env.SONGS_SHEET_URL;
  if (!dryRun && sheetUrl) {
    const dates = new Set(results.filter((d) => d.action === "apply" && d.created).map((d) => d.date));
    try {
      const csvUrl = sheetCsvUrl(sheetUrl);
      const res = csvUrl ? await fetch(csvUrl, { signal: AbortSignal.timeout(20000), cache: "no-store" }) : null;
      const text = res?.ok ? await res.text() : "";
      if (!text || text.trimStart().startsWith("<")) throw new Error("לא ניתן לקרוא את גיליון השירים");
      const all = parseSongSheet(text);
      const days = all.filter((d) => dates.has(d.date));
      const out = await applySongSheet(prisma, days);
      const missing = Array.from(dates).filter((d) => !all.some((x) => x.date === d));
      songs = { updated: out.updated, note: missing.length ? `אין שירים בגיליון לתאריכים: ${missing.join(", ")}` : null };
    } catch (e) {
      songs = { updated: 0, note: e instanceof Error ? e.message : "שגיאה במילוי שירים" };
    }
  }

  return NextResponse.json({
    weekStart: isoDay(ws),
    dryRun,
    songs,
    days: results,
    totals: {
      apply: results.filter((d) => d.action === "apply").length,
      placeholder: results.filter((d) => d.action === "placeholder").length,
      exists: results.filter((d) => d.action === "exists").length,
      errors: results.filter((d) => d.action === "error").length,
    },
  });
}
