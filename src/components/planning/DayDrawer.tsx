"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Trash2, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AdminOnly } from "@/components/providers/AdminOnly";
import { DAY_NAMES } from "@/lib/dates";
import type { DayPlan, MainPart, SeriesSummary } from "@/lib/planning";
import { LessonLinks, shortDate, Times, toRows } from "./views";

export interface Candidate {
  id: string;
  sourceRef: string | null;
  recordingDate: string | null;
  durationSec: number;
  parts: { id: string; partNumber: number; date: string | null; durationSec: number }[];
}

function hhmmSec(sec: number): string {
  const mins = Math.max(1, Math.round(sec / 60));
  return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
}

/** One <option> per lesson (or per part): title · recording date · length. */
export function candidateOptions(cands: Candidate[]) {
  return cands.flatMap((c) => {
    const title = c.sourceRef ?? c.id;
    if (c.parts.length === 0) {
      const extra = [shortDate(c.recordingDate), c.durationSec > 0 ? hhmmSec(c.durationSec) : null].filter(Boolean).join(" · ");
      return [<option key={c.id} value={c.id}>{title}{extra ? ` · ${extra}` : ""}</option>];
    }
    return c.parts.map((p) => {
      const extra = [shortDate(p.date ?? c.recordingDate), p.durationSec > 0 ? hhmmSec(p.durationSec) : null].filter(Boolean).join(" · ");
      return <option key={p.id} value={`${c.id}|${p.id}`}>{title} · חלק {p.partNumber}{extra ? ` · ${extra}` : ""}</option>;
    });
  });
}

interface HolidayLesson { id: string; sourceRef: string | null; recordingDate: string | null; durationSec: number; series: string | null; holidays: string[]; status: string; aired: boolean; pinnedOn: string | null }

const HOLIDAY_LABELS: Record<string, string> = {
  pesach: "פסח", sukkot: "סוכות", purim: "פורים", hanukkah: "חנוכה", "rosh-hashana": "ראש השנה", "yom-kippur": "יום כיפור",
  shavuot: "שבועות", "tu-bishvat": "ט״ו בשבט", "tu-beav": "ט״ו באב", "lag-baomer": "ל״ג בעומר",
};

/** Library lessons tagged for this day's holiday (KM tag saved at import): suggestions only, a person pins. */
function HolidayMaterial({ day, busy, call }: { day: DayPlan; busy: boolean; call: (url: string, method: string, body?: unknown) => Promise<void> }) {
  const [data, setData] = useState<{ lessons: HolidayLesson[] } | null>(null);
  const [all, setAll] = useState(false);
  const keys = day.holidayKeys.join(",");
  useEffect(() => {
    let live = true;
    fetch(`/api/planning/holiday-lessons?keys=${keys}`).then((r) => r.json()).then((d) => { if (live) setData(d); }).catch(() => { if (live) setData({ lessons: [] }); });
    return () => { live = false; };
  }, [keys, day.entries.length]);

  const pinnedHere = new Set(day.entries.filter((e) => e.kind === "holiday" && e.lessonId).map((e) => e.lessonId));
  const lessons = (data?.lessons ?? []).filter((l) => !pinnedHere.has(l.id));
  const shown = all ? lessons : lessons.slice(0, 8);
  const names = day.holidayKeys.map((k) => HOLIDAY_LABELS[k] ?? k).join(" · ");

  return (
    <div className="rounded-md border border-amber-300 bg-amber-50/60 p-2 dark:bg-amber-950/20">
      <h3 className="font-semibold mb-1">חומרים לחג: {names}</h3>
      {!data && <div className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />טוען…</div>}
      {data && lessons.length === 0 && (
        <p className="text-xs text-muted-foreground">
          אין בספרייה חומר מתויג לחג — כדאי להכין.
        </p>
      )}
      <ul className="space-y-1">
        {shown.map((l) => (
          <li key={l.id} className="flex items-start gap-2 border-s-[3px] border-amber-400 ps-2">
            <span className="w-14 shrink-0 text-base font-bold tabular-nums" dir="ltr" style={{ textAlign: "start" }}>{l.durationSec > 0 ? hhmmSec(l.durationSec) : "—"}</span>
            <span className="flex-1 leading-snug">
              {l.sourceRef}
              <span className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                <span className={l.aired ? "rounded bg-slate-200 px-1.5 text-slate-700" : l.status === "approved" ? "rounded bg-emerald-100 px-1.5 text-emerald-800" : "rounded bg-amber-100 px-1.5 text-amber-800"}>
                  {l.aired ? "שודר" : l.status === "approved" ? "מאושר" : "ממתין לאישור"}
                </span>
                {[l.series, shortDate(l.recordingDate) ? `הקלטה ${shortDate(l.recordingDate)}` : null, l.holidays.length > 1 ? l.holidays.map((k) => HOLIDAY_LABELS[k] ?? k).join("+") : null, l.pinnedOn ? `הוצמד ל־${l.pinnedOn.split("-").reverse().slice(0, 2).join(".")}` : null].filter(Boolean).join(" · ")}
              </span>
            </span>
            <AdminOnly>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => call("/api/planning/entries", "POST", { date: day.date, kind: "holiday", lessonId: l.id, label: l.sourceRef, pinned: true })}>קבע ליום</Button>
            </AdminOnly>
          </li>
        ))}
      </ul>
      {lessons.length > 8 && <Button size="sm" variant="ghost" className="mt-1" onClick={() => setAll((v) => !v)}>{all ? "הצג פחות" : `הצג את כל ${lessons.length}`}</Button>}
    </div>
  );
}

const MODES = [
  { id: "skip", label: "להשהות תוכנית רגילה" },
  { id: "continue", label: "להמשיך תוכנית רגילה" },
  { id: "partial", label: "חלק מהסדרות" },
];

export function DayDrawer({ day, series, onApplyWeek, onClose }: {
  day: DayPlan; series: SeriesSummary[]; onApplyWeek: (weekStart: string) => void; onClose: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<"note" | "lesson">("note");
  const pickable = series.filter((s) => s.inTemplate && s.mode !== "continuous");
  const [pinSeries, setPinSeries] = useState(pickable[0]?.id ?? "");
  const [cands, setCands] = useState<Candidate[]>([]);
  const [pinKey, setPinKey] = useState(""); // "lessonId" or "lessonId|partId"

  useEffect(() => {
    if (kind !== "lesson" || !pinSeries) return;
    let cancelled = false;
    fetch(`/api/planning/candidates?seriesId=${pinSeries}`).then((r) => r.json()).then((d) => {
      if (cancelled) return;
      setCands(d);
      setPinKey(d[0]?.id ?? "");
    });
    return () => { cancelled = true; };
  }, [kind, pinSeries]);
  const [text, setText] = useState("");

  async function call(url: string, method: string, body?: unknown) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "שגיאה");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "שגיאה");
    } finally {
      setBusy(false);
    }
  }

  async function addEntry() {
    if (kind === "lesson") {
      if (!pinKey) return;
      const [lessonId, lessonPartId] = pinKey.split("|");
      const c = cands.find((x) => x.id === lessonId);
      await call("/api/planning/entries", "POST", { date: day.date, kind: "lesson", seriesId: pinSeries, lessonId, lessonPartId: lessonPartId ?? null, label: c?.sourceRef ?? null, pinned: true });
      return;
    }
    if (!text.trim()) return;
    await call("/api/planning/entries", "POST", { date: day.date, kind: "note", label: text.trim(), pinned: false });
    setText("");
  }

  async function setPartial(eventId: string, current: string[] | null, id: string) {
    const next = new Set(current ?? []);
    if (next.has(id)) next.delete(id); else next.add(id);
    await call(`/api/planning/events/${eventId}`, "PATCH", { continueSeriesIds: Array.from(next) });
  }

  const running = series.filter((s) => s.running);

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            יום {DAY_NAMES[day.dow]} · {day.date.split("-").reverse().join(".")}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 text-sm">
          {day.events.map((e) => (
            <div key={e.id} className="rounded-md border border-border p-2 space-y-2">
              <div className="font-medium">★ {e.titleHe || e.titleEn}{e.titleHe && e.titleEn ? <span className="text-muted-foreground"> · {e.titleEn}</span> : null}</div>
              <div className="text-xs text-muted-foreground">
                {e.allDay ? "כל היום" : `${e.startTime ?? ""}–${e.endTime ?? ""}`}
                {e.endDate ? ` · עד ${e.endDate.split("-").reverse().join(".")}` : ""}
                {e.isHoliday ? " · חג" : ""}
                {e.studyLink && <> · <a href={e.studyLink} target="_blank" rel="noreferrer" className="underline">חומרי לימוד</a></>}
              </div>
              <AdminOnly>
                <div className="flex flex-wrap gap-1">
                  {MODES.map((m) => (
                    <Button key={m.id} size="sm" variant={e.regularMode === m.id ? "default" : "outline"} disabled={busy} onClick={() => call(`/api/planning/events/${e.id}`, "PATCH", { regularMode: m.id })}>
                      {m.label}
                    </Button>
                  ))}
                </div>
                {e.regularMode === "partial" && (
                  <div className="flex flex-wrap gap-1">
                    {running.map((s) => (
                      <Button key={s.id} size="sm" variant={e.continueSeriesIds?.includes(s.id) ? "default" : "outline"} disabled={busy} onClick={() => setPartial(e.id, e.continueSeriesIds, s.id)}>
                        {s.name}
                      </Button>
                    ))}
                  </div>
                )}
              </AdminOnly>
            </div>
          ))}

          {day.warnings.length > 0 && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200 space-y-1">
              {day.warnings.map((w, i) => <div key={i}>⚠ {w}</div>)}
            </div>
          )}

          {day.holidayKeys.length > 0 && <HolidayMaterial day={day} busy={busy} call={call} />}

          <div>
            <h3 className="font-semibold mb-1">חלקים עיקריים</h3>
            {day.sessions.length === 0 && (
              <p className="text-muted-foreground">
                {day.regular === "skip" && day.events.length ? "התוכנית הרגילה מושהית ביום זה — חומר מיוחד טרם תוכנן." : "אין תוכן מתוכנן."}
              </p>
            )}
            {day.sessions.map((s) => (
              <div key={s.sessionIndex} className="mb-2">
                {s.label && <div className="text-xs text-muted-foreground">{s.label}</div>}
                <ul className="space-y-1">
                  {toRows(s.parts).map((row, i) => {
                    const p = row.part;
                    return (
                      <li key={i} className="border-s-[3px] ps-2" style={{ borderColor: p.color ?? "#cbd5e1" }}>
                        <div className="flex gap-2">
                          <span className="w-28 shrink-0 text-lg"><Times row={row} /></span>
                          <span className="flex-1">
                            {p.label}
                            <span className="block text-xs text-muted-foreground">
                              {[row.types, p.seriesName, shortDate(p.lessonDate) ? `הקלטה ${shortDate(p.lessonDate)}` : null].filter(Boolean).join(" · ")}
                              {p.projected && ` · מתוכנן${p.auto ? " — נבחר אוטומטית" : p.entryId ? " — הוצמד" : ""}`}
                            </span>
                            <LessonLinks links={p.links} />
                          </span>
                        </div>
                        {p.holiday && p.entryId && (
                          <AdminOnly>
                            <Button size="sm" variant="outline" disabled={busy} onClick={() => call(`/api/planning/entries/${p.entryId}`, "DELETE")}>הסר מהיום</Button>
                          </AdminOnly>
                        )}
                        {p.projected && p.seriesId && !p.holiday && (
                          <AdminOnly>
                            <RowActions part={p} date={day.date} mode={series.find((x) => x.id === p.seriesId)?.mode ?? "pickable"} busy={busy} call={call} />
                          </AdminOnly>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>

          <div>
            <h3 className="font-semibold mb-1">הערות וחומר מיוחד</h3>
            <ul className="space-y-1">
              {day.entries.map((e) => (
                <li key={e.id} className="flex items-center gap-2">
                  <span className="flex-1">{e.kind === "skip" ? "⏭" : "📌"} {e.label ?? e.notes}{e.kind === "skip" ? " (מחיקה מבטלת את הדילוג)" : ""}</span>
                  <AdminOnly>
                    <Button size="icon-sm" variant="ghost" disabled={busy} onClick={() => call(`/api/planning/entries/${e.id}`, "DELETE")} aria-label="מחק"><Trash2 className="h-4 w-4" /></Button>
                  </AdminOnly>
                </li>
              ))}
              {day.entries.length === 0 && <li className="text-muted-foreground">אין הערות.</li>}
            </ul>
            <AdminOnly>
              <div className="flex gap-1 mt-2">
                <select className="rounded-md border border-border bg-background px-2 text-sm" value={kind} onChange={(e) => setKind(e.target.value as "note" | "lesson")}>
                  <option value="note">הערה</option>
                  <option value="lesson">הצמדת שיעור</option>
                </select>
                {kind === "lesson" && (
                  <>
                    <select className="rounded-md border border-border bg-background px-2 text-sm max-w-36" value={pinSeries} onChange={(e) => setPinSeries(e.target.value)}>
                      {pickable.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                    <select className="rounded-md border border-border bg-background px-2 text-sm flex-1 min-w-0" value={pinKey} onChange={(e) => setPinKey(e.target.value)}>
                      {cands.length === 0 && <option value="">אין שיעורים מאושרים</option>}
                      {candidateOptions(cands)}
                    </select>
                  </>
                )}
                {kind !== "lesson" && <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="למשל: שידור כנס, חומר מיוחד" />}
                <Button size="sm" onClick={addEntry} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "הוסף"}</Button>
              </div>
            </AdminOnly>
          </div>

          {error && <p className="text-destructive">{error}</p>}
          <div className="flex items-center gap-3">
            <Link href={`/lineup/${day.weekStart}`} className="text-primary underline text-sm">פתח את הלוח השבועי</Link>
            <AdminOnly><Button size="sm" variant="outline" onClick={() => onApplyWeek(day.weekStart)}>החל את השבוע על הלוח</Button></AdminOnly>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

type CallFn = (url: string, method: string, body?: unknown) => Promise<void>;

/** Per-row admin actions on a planned (projected) part: replace the lesson, skip the series for
 *  this day only, or drop a pin. Continuous series follow their fixed order, so no replace there. */
function RowActions({ part, date, mode, busy, call }: {
  part: MainPart; date: string; mode: string; busy: boolean; call: CallFn;
}) {
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [cands, setCands] = useState<Candidate[] | null>(null);
  const [key, setKey] = useState("");

  useEffect(() => {
    if (!picking || !part.seriesId) return;
    let cancelled = false;
    fetch(`/api/planning/candidates?seriesId=${part.seriesId}`).then((r) => r.json()).then((d) => {
      if (cancelled) return;
      setCands(d);
      setKey(d[0]?.id ?? "");
    });
    return () => { cancelled = true; };
  }, [picking, part.seriesId]);

  if (!open) {
    return <button className="mt-1 text-xs text-primary underline" onClick={() => setOpen(true)}>שינוי</button>;
  }

  async function replace() {
    if (!key || !part.seriesId) return;
    const [lessonId, lessonPartId] = key.split("|");
    const c = cands?.find((x) => x.id === lessonId);
    await call("/api/planning/entries", "POST", { date, kind: "lesson", seriesId: part.seriesId, lessonId, lessonPartId: lessonPartId ?? null, label: c?.sourceRef ?? null, pinned: true });
    setPicking(false);
    setOpen(false);
  }

  return (
    <div className="mt-1 space-y-1 rounded-md bg-muted/50 p-2">
      <div className="flex flex-wrap gap-1">
        <Button size="sm" variant="outline" disabled={busy} onClick={() => setPicking((v) => !v)}>החלף שיעור</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
          await call("/api/planning/entries", "POST", { date, kind: "skip", seriesId: part.seriesId, label: `דילוג: ${part.seriesName ?? ""}`, pinned: false });
          setOpen(false);
        }}>דלג על היום</Button>
        {part.entryId && <Button size="sm" variant="outline" disabled={busy} onClick={async () => { await call(`/api/planning/entries/${part.entryId}`, "DELETE"); setOpen(false); }}>בטל הצמדה</Button>}
        <Button size="sm" variant="ghost" onClick={() => { setPicking(false); setOpen(false); }}>סגור</Button>
      </div>
      {picking && (
        <div className="flex gap-1">
          <select className="rounded-md border border-border bg-background px-2 text-sm flex-1 min-w-0" value={key} onChange={(e) => setKey(e.target.value)}>
            {cands == null && <option value="">טוען…</option>}
            {cands?.length === 0 && <option value="">אין שיעורים מאושרים</option>}
            {cands && candidateOptions(cands)}
          </select>
          <Button size="sm" disabled={busy || !key} onClick={replace}>החלף</Button>
        </div>
      )}
      {mode === "continuous" && <p className="text-[11px] text-muted-foreground">סדרה רציפה: ההחלפה חלה על היום הזה בלבד, והסדרה ממשיכה אחר כך לפי הסדר. דילוג מזיז את הסדרה ליום הבא.</p>}
    </div>
  );
}
