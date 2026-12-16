"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2, Loader2, CalendarRange, ArrowUp, ArrowDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AdminOnly } from "@/components/providers/AdminOnly";
import type { SeriesSummary } from "@/lib/planning";
import { cn } from "@/lib/utils";

function fmt(iso: string) {
  return iso.split("-").reverse().join(".");
}

function shortStatus(s: SeriesSummary): string {
  if (s.mode === "continuous") return `${s.remaining}/${s.total}${s.projectedEnd ? ` · עד ${fmt(s.projectedEnd).slice(0, 5)}` : ""}`;
  return s.remaining > 0 ? `מאגר ${s.remaining}` : "אין מאושרים";
}

function fullStatus(s: SeriesSummary): string {
  const base = s.mode === "continuous"
    ? `נותרו ${s.remaining} מתוך ${s.total}${s.projectedEnd ? ` · צפוי להסתיים ${fmt(s.projectedEnd)}` : ""}`
    : `במאגר (לא שודרו): ${s.remaining}${s.pending ? ` · מתוכם ${s.pending} ממתינים לאישור` : ""}`;
  const wins = s.windows.length ? ` · פעילה: ${s.windows.map((w) => `${fmt(w.startDate)}–${w.endDate ? fmt(w.endDate) : "ללא סיום"}`).join(", ")}` : "";
  return `${s.name} — ${base}${wins}`;
}

export function SeriesPanel({ series, today }: { series: SeriesSummary[]; today: string }) {
  const [editing, setEditing] = useState<SeriesSummary | null>(null);
  const inTemplate = series.filter((s) => s.inTemplate);
  if (inTemplate.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2" aria-label="סדרות">
      <span className="text-xs font-semibold text-muted-foreground me-1">סדרות</span>
      {inTemplate.map((s) => <Chip key={s.id} s={s} onEdit={setEditing} />)}
      {editing && <WindowsDialog series={editing} all={series.filter((x) => x.total > 0)} today={today} onClose={() => setEditing(null)} />}
    </div>
  );
}

function Chip({ s, onEdit }: { s: SeriesSummary; onEdit: (s: SeriesSummary) => void }) {
  const problem = (s.mode !== "continuous" && s.remaining === 0) || s.endingSoon || s.orderUnknown;
  const idle = !s.running;
  return (
    <div
      className={cn("flex items-center gap-1.5 rounded-full border bg-card ps-1 pe-2 py-0.5 text-xs max-w-72", problem ? "border-red-300" : "border-border", idle && "opacity-70")}
      title={`${fullStatus(s)}${s.endingSoon ? " · מסתיימת בקרוב — לתכנן המשך" : ""}${s.orderUnknown ? " · סדר השיעורים לא מוגדר — ההמשך הוא ניחוש (אפשר להגדיר בעריכה)" : ""}${!s.active && !problem ? " · לא פעילה בתקופה הנוכחית" : ""}`}
    >
      <span className="h-3 w-3 rounded-full shrink-0" style={{ background: s.color ?? "#94a3b8" }} />
      <span className="truncate font-medium">{s.name}</span>
      <span className={cn("shrink-0 tabular-nums", problem ? "text-red-600" : "text-muted-foreground")}>{shortStatus(s)}</span>
      {s.endingSoon && <span className="shrink-0 text-red-600">⚠</span>}
      {s.orderUnknown && <span className="shrink-0 text-red-600" title="סדר השיעורים לא מוגדר">סדר?</span>}
      <AdminOnly>
        <button className="shrink-0 text-muted-foreground hover:text-foreground" title="תקופות פעילות" onClick={() => onEdit(s)}><CalendarRange className="h-3.5 w-3.5" /></button>
      </AdminOnly>
    </div>
  );
}

function WindowsDialog({ series, all, today, onClose }: { series: SeriesSummary; all: SeriesSummary[]; today: string; onClose: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState("");
  const [swDate, setSwDate] = useState(today);
  const [swTo, setSwTo] = useState(all.find((s) => s.id !== series.id)?.id ?? "");

  async function call(url: string, method: string, body?: unknown) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "שגיאה");
      router.refresh();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "שגיאה");
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>{series.name}</DialogTitle></DialogHeader>
        <div className="space-y-4 text-sm">
          <p className="text-muted-foreground text-xs">
            סדרה עם תקופות פעילה רק בהן. סדרה בלי תקופות: מתמשכת פעילה תמיד, וניתנת לבחירה פעילה אם שודרה ב-14 הימים האחרונים.
          </p>
          <div>
            <h3 className="font-semibold mb-1">תקופות פעילות</h3>
            {series.windows.length === 0 && <p className="text-muted-foreground">אין תקופות מוגדרות.</p>}
            <ul className="space-y-1">
              {series.windows.map((w) => (
                <li key={w.id} className="flex items-center gap-2">
                  <span className="flex-1">{fmt(w.startDate)} – {w.endDate ? fmt(w.endDate) : "ללא סיום"}</span>
                  <Button size="icon-sm" variant="ghost" disabled={busy} onClick={() => call(`/api/planning/series-windows/${w.id}`, "DELETE")} aria-label="מחק"><Trash2 className="h-4 w-4" /></Button>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-1 mt-2">
              <Input type="date" className="w-36" value={start} onChange={(e) => setStart(e.target.value)} />
              <span>עד</span>
              <Input type="date" className="w-36" value={end} onChange={(e) => setEnd(e.target.value)} />
              <Button size="sm" disabled={busy || !start} onClick={() => call("/api/planning/series-windows", "POST", { seriesId: series.id, startDate: start, endDate: end || null })}>הוסף</Button>
            </div>
          </div>
          <div className="border-t border-border pt-3">
            <h3 className="font-semibold mb-1">להחליף סדרה</h3>
            <p className="text-xs text-muted-foreground mb-1">מהתאריך שנבחר, הסדרה הזו מסתיימת והסדרה שתבחרו תופסת את מקומה בתבניות (אותם משבצות ואותם ימים). אפשר לבחור כל סדרה שיש בה שיעורים.</p>
            <div className="flex flex-wrap items-center gap-1">
              <span>מ־</span>
              <Input type="date" className="w-36" value={swDate} onChange={(e) => setSwDate(e.target.value)} />
              <select className="rounded-md border border-border bg-background px-2 py-1 text-sm max-w-52" value={swTo} onChange={(e) => setSwTo(e.target.value)}>
                {all.filter((s) => s.id !== series.id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <Button size="sm" disabled={busy || !swTo || !swDate} onClick={async () => { if (await call("/api/planning/series-windows/switch", "POST", { fromSeriesId: series.id, toSeriesId: swTo, date: swDate })) onClose(); }}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "החלף"}
              </Button>
            </div>
          </div>
          {series.mode === "continuous" && <OrderEditor series={series} onSaved={() => router.refresh()} />}
          {error && <p className="text-destructive">{error}</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}

interface OrderLesson { id: string; sourceRef: string | null; videoDurationSec: number | null }

/** Reorder the unaired lessons of a continuous series. Saving writes collectionOrder = position,
 *  which both the planner and the real lineup (apply-day) sort by. */
function OrderEditor({ series, onSaved }: { series: SeriesSummary; onSaved: () => void }) {
  const [lessons, setLessons] = useState<OrderLesson[] | null>(null);
  const [known, setKnown] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/planning/series-order?seriesId=${series.id}`).then((r) => r.json()).then((d) => {
      if (cancelled) return;
      setLessons(d.lessons);
      setKnown(d.orderKnown);
    });
    return () => { cancelled = true; };
  }, [series.id]);

  function move(i: number, dir: -1 | 1) {
    if (!lessons) return;
    const j = i + dir;
    if (j < 0 || j >= lessons.length) return;
    const next = lessons.slice();
    [next[i], next[j]] = [next[j], next[i]];
    setLessons(next);
    setDirty(true);
    setMsg(null);
  }

  async function save() {
    if (!lessons) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/planning/series-order", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ seriesId: series.id, lessonIds: lessons.map((l) => l.id) }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "שגיאה");
      setDirty(false);
      setKnown(true);
      setMsg("הסדר נשמר");
      onSaved();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "שגיאה");
    } finally {
      setBusy(false);
    }
  }

  if (!lessons || lessons.length < 2) return null;
  return (
    <div className="border-t border-border pt-3">
      <h3 className="font-semibold mb-1">סדר השיעורים בסדרה</h3>
      <p className="text-xs text-muted-foreground mb-1">
        {known ? "שיעורים שטרם שודרו, לפי הסדר הנוכחי." : "לשיעורים אין מספר סדר או תאריך, ולכן הסדר כאן הוא ניחוש — כדאי לסדר ולשמור."}
        {" "}השמירה קובעת את מספר הסדר של השיעורים, וגם הלוח האמיתי ימשיך לפיו.
      </p>
      <ol className="space-y-1 max-h-56 overflow-y-auto">
        {lessons.map((l, i) => (
          <li key={l.id} className="flex items-center gap-1">
            <span className="w-5 text-xs text-muted-foreground tabular-nums">{i + 1}</span>
            <span className="flex-1 truncate">{l.sourceRef ?? l.id}</span>
            <Button size="icon-sm" variant="ghost" disabled={busy || i === 0} onClick={() => move(i, -1)} aria-label="למעלה"><ArrowUp className="h-4 w-4" /></Button>
            <Button size="icon-sm" variant="ghost" disabled={busy || i === lessons.length - 1} onClick={() => move(i, 1)} aria-label="למטה"><ArrowDown className="h-4 w-4" /></Button>
          </li>
        ))}
      </ol>
      <div className="flex items-center gap-2 mt-2">
        <Button size="sm" disabled={busy || !dirty} onClick={save}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "שמור סדר"}</Button>
        {msg && <span className="text-xs text-muted-foreground">{msg}</span>}
      </div>
    </div>
  );
}
