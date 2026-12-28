import type { PrismaClient } from "@prisma/client";
import { addDays, isoDay } from "@/lib/dates";

/** Google Sheets link -> CSV export URL (the sheet must be viewable by link). */
export function sheetCsvUrl(link: string): string | null {
  const id = link.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/)?.[1];
  if (!id) return null;
  const gid = link.match(/[?#&]gid=(\d+)/)?.[1];
  return `https://docs.google.com/spreadsheets/d/${id}/export?format=csv${gid ? `&gid=${gid}` : ""}`;
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export interface SongDay { date: string; mid: string | null; end: string | null }

/** Monthly playlist sheet: a header row with "תאריך", "בוקר – אמצע", "בוקר – סוף" (+ noon/evening, unused here). */
export function parseSongSheet(csv: string): SongDay[] {
  const rows = parseCsv(csv);
  const hi = rows.findIndex((r) => r.some((c) => c.trim() === "תאריך") && r.some((c) => c.includes("אמצע")));
  if (hi < 0) throw new Error("לא נמצאה שורת כותרות (תאריך / בוקר – אמצע / בוקר – סוף) בגיליון");
  const h = rows[hi].map((c) => c.trim());
  const di = h.indexOf("תאריך"), mi = h.findIndex((c) => c.includes("אמצע")), ei = h.findIndex((c) => c.includes("סוף"));
  const out: SongDay[] = [];
  for (const r of rows.slice(hi + 1)) {
    const date = (r[di] ?? "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    out.push({ date, mid: (r[mi] ?? "").trim() || null, end: ei >= 0 ? (r[ei] ?? "").trim() || null : null });
  }
  return out;
}

/**
 * Fills the morning broadcast's song slots from the playlist: the first song slot of a day is
 * "בוקר – אמצע" (after "שיר ביחד"), the last is "בוקר – סוף" (before the closing). The song name goes
 * in the slot's mediaCode, as the existing lineups do. Overwrites what is there; days without a lineup
 * are reported, not created. An old content text on the song (narratorScript) is cleared with it, so the
 * table cannot go on naming another song.
 */
export async function applySongSheet(prisma: PrismaClient, days: SongDay[]) {
  const byDate = new Map(days.map((d) => [d.date, d]));
  if (days.length === 0) return { updated: 0, unchanged: 0, missingDays: [] as string[], oddDays: [] as string[] };
  const dates = days.map((d) => d.date).sort();
  const lo = new Date(dates[0] + "T00:00:00.000Z"), hi = new Date(dates[dates.length - 1] + "T00:00:00.000Z");
  const lineups = await prisma.lineup.findMany({
    where: { weekStart: { gte: addDays(lo, -6), lte: hi } },
    include: { days: { where: { sessionIndex: 0 }, include: { slots: { where: { slotType: "song", parentSlotId: null }, orderBy: { sortOrder: "asc" } } } } },
  });
  let updated = 0, unchanged = 0;
  const seen = new Set<string>(), oddDays: string[] = [];
  for (const l of lineups) {
    for (const d of l.days) {
      const date = isoDay(addDays(l.weekStart, d.dayOfWeek));
      const row = byDate.get(date);
      if (!row) continue;
      seen.add(date);
      const songs = d.slots;
      if (songs.length === 0) { oddDays.push(`${date}: אין משבצות שיר`); continue; }
      if (songs.length === 1) oddDays.push(`${date}: משבצת שיר אחת בלבד (הוזן "אמצע")`);
      const targets: [typeof songs[number], string | null][] = [[songs[0], row.mid]];
      if (songs.length > 1) targets.push([songs[songs.length - 1], row.end]);
      for (const [slot, name] of targets) {
        if (!name) continue;
        if (slot.mediaCode === name && !slot.narratorScript) { unchanged++; continue; }
        await prisma.lineupSlot.update({ where: { id: slot.id }, data: { mediaCode: name, narratorScript: null } });
        updated++;
      }
    }
  }
  return { updated, unchanged, missingDays: dates.filter((d) => !seen.has(d)), oddDays };
}
