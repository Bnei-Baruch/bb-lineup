"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { DAY_NAMES } from "@/lib/dates";
import type { MainPart } from "@/lib/planning";
import { toRows, Times } from "./views";
import { cn } from "@/lib/utils";

interface DayResult { date: string; dow: number; action: string; summary: string[]; parts?: MainPart[]; warnings: string[]; created?: number }
interface Result { weekStart: string; dryRun: boolean; songs?: { updated: number; note: string | null } | null; days: DayResult[]; totals: { apply: number; placeholder: number; exists: number; errors: number } }

const BADGE: Record<string, string> = {
  apply: "bg-emerald-100 text-emerald-800",
  placeholder: "bg-amber-100 text-amber-800",
  exists: "bg-slate-100 text-slate-600",
  past: "bg-slate-100 text-slate-500",
  nothing: "bg-slate-100 text-slate-500",
  error: "bg-red-100 text-red-700",
};

const ACTION: Record<string, string> = {
  apply: "ייווצר מהתבנית",
  placeholder: "ייווצר מציין מקום (יום מיוחד)",
  exists: "קיים כבר — לא ישונה",
  past: "עבר",
  nothing: "אין תבנית",
  error: "שגיאה",
};

export function ApplyWeekDialog({ weekStart, onClose }: { weekStart: string; onClose: () => void }) {
  const router = useRouter();
  const [data, setData] = useState<Result | null>(null);
  const [busy, setBusy] = useState(true);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(dryRun: boolean) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/planning/apply-week", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ weekStart, dryRun }) });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "שגיאה");
      setData(body);
      if (!dryRun) { setDone(true); router.refresh(); }
    } catch (e) {
      setError(e instanceof Error ? e.message : "שגיאה");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    run(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const actionable = (data?.totals.apply ?? 0) + (data?.totals.placeholder ?? 0);

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{done ? "הלוח נוצר" : "החלת התכנון על הלוח"} · שבוע {weekStart.split("-").reverse().join(".")}</DialogTitle></DialogHeader>
        <div className="space-y-3 text-sm">
          {busy && <div className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{done ? "מחיל…" : "בודק…"}</div>}
          {error && <p className="text-destructive">{error}</p>}
          {done && data?.songs && (
            <p className={cn("rounded-md border p-2 text-xs", data.songs.note ? "border-amber-300 bg-amber-50 text-amber-900" : "border-border bg-muted/40")}>
              שירים מהגיליון: מולאו {data.songs.updated} משבצות{data.songs.note ? ` · ${data.songs.note}` : ""}
            </p>
          )}
          {data && (
            <ul className="space-y-3">
              {data.days.map((d) => {
                const rows = toRows(d.parts ?? []);
                const quiet = d.action === "exists" || d.action === "past" || d.action === "nothing";
                return (
                  <li key={d.date} className={cn("rounded-lg border p-3", quiet ? "border-border bg-muted/40" : "border-border bg-card shadow-sm")}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-base font-bold">{DAY_NAMES[d.dow]} <span className="tabular-nums">{d.date.slice(8)}.{d.date.slice(5, 7)}</span></span>
                      <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-medium", BADGE[d.action])}>
                        {ACTION[d.action] ?? d.action}{done && d.created != null ? ` · נוצרו ${d.created} שורות` : ""}
                      </span>
                    </div>
                    {d.action === "placeholder" && d.summary.length > 0 && (
                      <div className="mt-2 text-sm font-medium">{d.summary.join(" · ")}</div>
                    )}
                    {rows.length > 0 && !quiet && (
                      <div className="mt-2.5 space-y-2">
                        {rows.map((row, i) => (
                          <div key={i} className="flex items-start gap-3 border-s-4 ps-2.5" style={{ borderColor: row.part.color ?? "#cbd5e1" }}>
                            <Times row={row} />
                            <div className="min-w-0 flex-1 leading-snug">
                              <div className="text-sm font-semibold">{row.part.label}</div>
                              <div className="text-xs text-muted-foreground">
                                {[row.part.seriesName, row.types, row.part.lessonDate ? row.part.lessonDate.split("-").reverse().join(".") : null].filter(Boolean).join(" · ")}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    {d.warnings.length > 0 && (
                      <div className="mt-2.5 space-y-1 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                        {d.warnings.map((w, i) => <div key={i}>⚠ {w}</div>)}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <div className="flex items-center gap-2 pt-1">
            {!done && <Button disabled={busy || actionable === 0} onClick={() => run(false)}>החל על הלוח ({actionable} ימים)</Button>}
            {done && <Link href={`/lineup/${weekStart}`} className="text-primary underline">פתח את הלוח השבועי</Link>}
            <Button variant="outline" onClick={onClose}>{done ? "סגור" : "ביטול"}</Button>
            {!done && <span className="text-xs text-muted-foreground">ימים שכבר יש בהם שורות לא יידרסו.</span>}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
