"use client";

import { cn } from "@/lib/utils";
import { DAY_NAMES } from "@/lib/dates";
import { SLOT_TYPE_LABELS, SlotType } from "@/types";
import type { DayPlan, SeriesSummary, MainPart } from "@/lib/planning";

const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];

export function dayTone(d: DayPlan): string {
  if (d.regular === "skip" && d.events.length) return "bg-red-100 dark:bg-red-950/40";
  if (d.events.length) return "bg-amber-100 dark:bg-amber-950/40";
  if (d.source === "lineup") return "bg-blue-100 dark:bg-blue-950/40";
  if (d.source === "projected") return "bg-green-100 dark:bg-green-950/40";
  return "bg-muted/40";
}

function evTitle(e: DayPlan["events"][number]) {
  return e.titleHe || e.titleEn || "אירוע";
}

/** The feed can hold several identical events for a day — show each title once. */
function uniqueEvents(events: DayPlan["events"]) {
  const seen = new Set<string>();
  return events.filter((e) => { const t = evTitle(e); if (seen.has(t)) return false; seen.add(t); return true; });
}

/** Hours:minutes, no seconds (e.g. 2114s -> "00:35"). */
function hhmm(sec: number | null | undefined): string | null {
  if (!sec || sec <= 0) return null;
  const mins = Math.max(1, Math.round(sec / 60));
  return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
}

export function durationText(p: MainPart): string | null {
  return hhmm(p.durationSec);
}

export function shortDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
}

/** One display row: usually one part; a lesson's article reading + recording are merged into one
 *  row with both durations (it is the same lesson twice). */
export interface Row {
  part: MainPart;
  times: { tag: string | null; text: string }[];
  types: string;
}

const MERGE_TAG: Record<string, string> = { article_reading: "קריאה", recorded_lesson: "שיעור" };

export function toRows(parts: MainPart[]): Row[] {
  const rows: Row[] = [];
  const merged = new Map<string, Row>();
  for (const p of parts) {
    const mergeable = !!p.lessonId && (p.slotType === "article_reading" || p.slotType === "recorded_lesson");
    const key = mergeable ? `${p.lessonId}|${p.lessonPartId ?? ""}` : null;
    const typeLabel = SLOT_TYPE_LABELS[p.slotType as SlotType] ?? p.slotType;
    const text = hhmm(p.durationSec);
    const existing = key ? merged.get(key) : undefined;
    if (existing) {
      if (text) existing.times.push({ tag: MERGE_TAG[p.slotType], text });
      existing.types += ` + ${typeLabel}`;
      existing.part = { ...existing.part, durationSec: (existing.part.durationSec ?? 0) + (p.durationSec ?? 0) };
      continue;
    }
    const row: Row = { part: p, times: text ? [{ tag: null, text }] : [], types: typeLabel };
    if (key) {
      // tag the first one too, once a partner shows up (done lazily below)
      merged.set(key, row);
    }
    rows.push(row);
  }
  for (const r of rows) {
    if (r.times.length > 1) r.times = r.times.map((t, i) => ({ ...t, tag: t.tag ?? (i === 0 ? MERGE_TAG[r.part.slotType] ?? null : null) }));
  }
  return rows;
}

/** The duration column: one or two durations (reading / recording). */
export function Times({ row, compact }: { row: Row; compact?: boolean }) {
  if (compact) {
    return <span className="shrink-0 font-bold tabular-nums not-italic text-xs" dir="ltr" style={{ textAlign: "start" }}>{row.times.map((t) => t.text).join(" + ")}</span>;
  }
  return (
    <span className="shrink-0 w-16 not-italic" dir="ltr" style={{ textAlign: "start" }}>
      {row.times.map((t, i) => (
        <span key={i} className="flex items-baseline gap-1 leading-tight">
          <span className={cn("font-bold tabular-nums", row.times.length > 1 ? "text-sm" : "text-base")}>{t.text}</span>
          {t.tag && <span className="text-[9px] font-normal text-muted-foreground" dir="rtl">{t.tag}</span>}
        </span>
      ))}
    </span>
  );
}

export function LessonLinks({ links }: { links?: MainPart["links"] }) {
  if (!links || (!links.transcript && !links.video)) return null;
  const cls = "text-[10px] text-primary underline underline-offset-2 hover:no-underline";
  return (
    <div className="mt-0.5 flex gap-2" onClick={(e) => e.stopPropagation()}>
      {links.transcript && <a href={links.transcript} target="_blank" rel="noopener noreferrer" className={cls}>תמלול</a>}
      {links.video && <a href={links.video} target="_blank" rel="noopener noreferrer" className={cls}>וידאו</a>}
    </div>
  );
}

function Part({ row, compact }: { row: Row; compact?: boolean }) {
  const p = row.part;
  const date = shortDate(p.lessonDate);
  return (
    <div
      className={cn("border-s-[3px] ps-1.5 flex items-start gap-2 leading-tight", compact ? "text-[11px]" : "text-xs", p.projected && "opacity-80 italic")}
      style={{ borderColor: p.color ?? "#cbd5e1" }}
      title={`${row.times.map((t) => (t.tag ? `${t.tag} ${t.text}` : t.text)).join(" · ")} · ${row.types} · ${p.seriesName ? p.seriesName + " — " : ""}${p.label}${date ? " · " + date : ""}`}
    >
      {/* first in an RTL row = the right edge */}
      <Times row={row} compact={compact} />
      <div className="min-w-0 flex-1">
        <div className={compact ? "truncate" : undefined}>{p.label}</div>
        {!compact && (
          <div className="text-[10px] text-muted-foreground">
            {row.types}{date ? ` · הקלטה ${date}` : ""}
          </div>
        )}
        {!compact && <LessonLinks links={p.links} />}
      </div>
    </div>
  );
}

function WarnBadge({ d }: { d: DayPlan }) {
  if (!d.warnings.length) return null;
  return <span className="text-[10px] rounded bg-amber-200 px-1 text-amber-900" title={d.warnings.join("\n")}>⚠ חריגה אפשרית</span>;
}

function RegularBadge({ d }: { d: DayPlan }) {
  if (!d.events.length) return null;
  if (d.regular === "skip") return <span className="text-[10px] rounded bg-red-200 px-1 text-red-900">תוכנית רגילה מושהית</span>;
  if (d.regular === "partial") return <span className="text-[10px] rounded bg-amber-200 px-1 text-amber-900">חלק מהסדרות ממשיכות</span>;
  return <span className="text-[10px] rounded bg-amber-200 px-1 text-amber-900">התוכנית ממשיכה</span>;
}

function dayParts(d: DayPlan): Row[] {
  return d.sessions.flatMap((s) => toRows(s.parts));
}

export function WeekView({ days, today, onOpen }: { days: DayPlan[]; today: string; onOpen: (d: string) => void }) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-7 gap-2">
      {days.map((d) => (
        <button key={d.date} onClick={() => onOpen(d.date)} className={cn("rounded-lg border border-border p-2 text-start space-y-1.5 min-h-40 hover:ring-2 hover:ring-primary/40", dayTone(d), d.date === today && "ring-2 ring-primary")}>
          <div className="flex items-center justify-between">
            <span className="font-semibold text-sm">{DAY_NAMES[d.dow]}</span>
            <span className="text-xs text-muted-foreground">{d.date.slice(8)}.{d.date.slice(5, 7)}</span>
          </div>
          {uniqueEvents(d.events).map((e) => <div key={e.id} className="text-xs font-medium">★ {evTitle(e)}</div>)}
          <RegularBadge d={d} />
          <WarnBadge d={d} />
          {d.sessions.map((s) => (
            <div key={s.sessionIndex} className="space-y-1">
              {d.sessions.length > 1 && s.label && <div className="text-[10px] text-muted-foreground">{s.label}</div>}
              {toRows(s.parts).map((r, i) => <Part key={i} row={r} />)}
            </div>
          ))}
          {d.entries.map((e) => <div key={e.id} className="text-xs rounded bg-background/70 px-1">📌 {e.label ?? e.notes ?? "הערה"}</div>)}
          {d.regular === "skip" && d.events.length > 0 && d.entries.length === 0 && d.source !== "lineup" && (
            <div className="text-[11px] text-muted-foreground">חומר מיוחד — טרם תוכנן</div>
          )}
        </button>
      ))}
    </div>
  );
}

export function MonthView({ days, month, today, onOpen }: { days: DayPlan[]; month: number; today: string; onOpen: (d: string) => void }) {
  return (
    <div>
      <div className="grid grid-cols-7 gap-1 mb-1 text-xs text-center text-muted-foreground">
        {DAY_NAMES.map((n) => <div key={n}>{n}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {days.map((d) => {
          const inMonth = Number(d.date.slice(5, 7)) - 1 === month;
          const parts = dayParts(d);
          return (
            <button key={d.date} onClick={() => onOpen(d.date)} className={cn("rounded-md border border-border p-1 text-start min-h-24 space-y-0.5 overflow-hidden hover:ring-2 hover:ring-primary/40", dayTone(d), !inMonth && "opacity-40", d.date === today && "ring-2 ring-primary")}>
              <div className="text-xs text-muted-foreground">{Number(d.date.slice(8))}</div>
              {uniqueEvents(d.events).slice(0, 2).map((e) => <div key={e.id} className="text-[11px] font-medium truncate">★ {evTitle(e)}</div>)}
              {parts.slice(0, d.events.length ? 1 : 3).map((r, i) => <Part key={i} row={r} compact />)}
              {parts.length > (d.events.length ? 1 : 3) && <div className="text-[10px] text-muted-foreground">+{parts.length - (d.events.length ? 1 : 3)}</div>}
              {d.warnings.length > 0 && <div className="text-[11px] text-amber-700" title={d.warnings.join("\n")}>⚠</div>}
              {d.entries.length > 0 && <div className="text-[11px]">📌 {d.entries.length}</div>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function YearView({ days, year, today, series, onMonth }: {
  days: DayPlan[]; year: number; today: string; series: SeriesSummary[]; onMonth: (m: number) => void;
}) {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const running = series.filter((s) => s.running);
  const yearStart = Date.UTC(year, 0, 1);
  const yearMs = Date.UTC(year + 1, 0, 1) - yearStart;
  const pct = (iso: string) => Math.min(100, Math.max(0, ((new Date(iso + "T00:00:00.000Z").getTime() - yearStart) / yearMs) * 100));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
        {MONTHS.map((name, m) => {
          const first = new Date(Date.UTC(year, m, 1));
          const count = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
          const cells: (DayPlan | null)[] = Array(first.getUTCDay()).fill(null);
          for (let i = 1; i <= count; i++) cells.push(byDate.get(`${year}-${String(m + 1).padStart(2, "0")}-${String(i).padStart(2, "0")}`) ?? null);
          const monthEvents = new Map<string, string>();
          for (const c of cells) c?.events.forEach((e) => monthEvents.set(e.id, evTitle(e)));
          return (
            <button key={name} onClick={() => onMonth(m)} className="rounded-lg border border-border p-2 text-start hover:ring-2 hover:ring-primary/40">
              <div className="font-semibold text-sm mb-1">{name}</div>
              <div className="grid grid-cols-7 gap-0.5">
                {cells.map((c, i) => (
                  <div key={i} className={cn("aspect-square rounded-[3px] text-[9px] flex items-center justify-center", c ? dayTone(c) : "", c?.date === today && "ring-1 ring-primary")} title={c?.events.map(evTitle).join(", ")}>
                    {c ? Number(c.date.slice(8)) : ""}
                  </div>
                ))}
              </div>
              <div className="mt-1 space-y-0.5">
                {Array.from(monthEvents.values()).slice(0, 3).map((t) => <div key={t} className="text-[10px] truncate text-muted-foreground">★ {t}</div>)}
                {monthEvents.size > 3 && <div className="text-[10px] text-muted-foreground">+{monthEvents.size - 3} נוספים</div>}
              </div>
            </button>
          );
        })}
      </div>

      {running.length > 0 && (
        <div className="rounded-lg border border-border p-3 space-y-2">
          <h3 className="text-sm font-semibold">ציר סדרות</h3>
          {running.map((s) => (
            <div key={s.id} className="flex items-center gap-2 text-xs">
              <span className="w-40 truncate">{s.name}</span>
              <div className="relative h-3 flex-1 rounded bg-muted">
                <div
                  className="absolute h-3 rounded"
                  style={{
                    background: s.color ?? "#94a3b8",
                    insetInlineStart: `${pct(today)}%`,
                    width: `${Math.max(1, (s.projectedEnd ? pct(s.projectedEnd) : 100) - pct(today))}%`,
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
