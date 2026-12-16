"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AdminOnly } from "@/components/providers/AdminOnly";
import { cn } from "@/lib/utils";
import { addDays } from "@/lib/dates";
import type { PlanResult, DayPlan } from "@/lib/planning";
import { WeekView, MonthView, YearView } from "./views";
import { SeriesPanel } from "./SeriesPanel";
import { DayDrawer } from "./DayDrawer";
import { ApplyWeekDialog } from "./ApplyWeekDialog";

type View = "week" | "month" | "year";
const VIEWS: { id: View; label: string }[] = [
  { id: "week", label: "שבוע" },
  { id: "month", label: "חודש" },
  { id: "year", label: "שנה" },
];
const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];

function shift(date: string, view: View, dir: 1 | -1): string {
  const d = new Date(date + "T00:00:00.000Z");
  if (view === "week") return addDays(d, 7 * dir).toISOString().slice(0, 10);
  if (view === "month") return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + dir, 1)).toISOString().slice(0, 10);
  return new Date(Date.UTC(d.getUTCFullYear() + dir, 0, 1)).toISOString().slice(0, 10);
}

export function PlanningView({ view, date, today, plan }: {
  view: View; date: string; today: string; plan: PlanResult;
}) {
  const router = useRouter();
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [applyWeek, setApplyWeek] = useState<string | null>(null);

  const d = new Date(date + "T00:00:00.000Z");
  const title =
    view === "year" ? String(d.getUTCFullYear()) :
    view === "month" ? `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` :
    `שבוע ${plan.days[0]?.date.split("-").reverse().join(".")} – ${plan.days[plan.days.length - 1]?.date.split("-").reverse().join(".")}`;

  function go(next: { view?: View; date?: string }) {
    router.push(`/planning?view=${next.view ?? view}&date=${next.date ?? date}`);
  }

  async function sync() {
    setSyncing(true);
    setSyncMsg(null);
    try {
      const res = await fetch("/api/sync/events", { method: "POST" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "שגיאה");
      const evMsg = `סונכרנו ${body.fetched} אירועים (${body.upcoming} עתידיים)`;
      setSyncMsg(evMsg);
      // KM holiday tags for lessons imported before tags were saved (resumable, repeat until done)
      for (let i = 0; i < 20; i++) {
        const t = await fetch("/api/sync/lesson-tags", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        const tb = await t.json();
        if (!t.ok) break;
        setSyncMsg(`${evMsg} · תגיות KM: נותרו ${tb.remaining}`);
        if (tb.remaining === 0 || tb.synced + tb.failed === 0) break;
      }
      // article reading times missing on lessons (resumable)
      for (let i = 0; i < 20; i++) {
        const t = await fetch("/api/sync/reading-times", { method: "POST" });
        const tb = await t.json();
        if (!t.ok) break;
        setSyncMsg(`${evMsg} · זמני קריאה: נותרו ${tb.remaining}`);
        if (tb.remaining === 0 || tb.synced === 0) break;
      }
      router.refresh();
    } catch (e) {
      setSyncMsg(e instanceof Error ? e.message : "שגיאה בסנכרון");
    } finally {
      setSyncing(false);
    }
  }

  const day: DayPlan | undefined = openDay ? plan.days.find((x) => x.date === openDay) : undefined;

  return (
    <div className="p-4 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-bold me-2">תכנון קדימה</h1>
        <div className="flex rounded-md border border-border overflow-hidden">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              onClick={() => go({ view: v.id })}
              className={cn("px-3 py-1 text-sm", v.id === view ? "bg-primary text-primary-foreground" : "hover:bg-accent")}
            >
              {v.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon-sm" onClick={() => go({ date: shift(date, view, -1) })} aria-label="הקודם"><ChevronRight className="h-4 w-4" /></Button>
          <Button variant="outline" size="sm" onClick={() => go({ date: today })}>היום</Button>
          <Button variant="outline" size="icon-sm" onClick={() => go({ date: shift(date, view, 1) })} aria-label="הבא"><ChevronLeft className="h-4 w-4" /></Button>
        </div>
        <span className="font-medium">{title}</span>
        <AdminOnly>
          <div className="ms-auto flex items-center gap-2">
            {syncMsg && <span className="text-xs text-muted-foreground">{syncMsg}</span>}
            {view === "week" && plan.days[0] && (
              <Button size="sm" onClick={() => setApplyWeek(plan.days[0].weekStart)}>החל על הלוח</Button>
            )}
            <Button variant="outline" size="sm" onClick={sync} disabled={syncing}>
              {syncing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              סנכרון אירועים
            </Button>
          </div>
        </AdminOnly>
      </div>

      <SeriesPanel series={plan.series} today={today} />

      <div className="w-full min-w-0">
        {view === "week" && <WeekView days={plan.days} today={today} onOpen={setOpenDay} />}
        {view === "month" && <MonthView days={plan.days} month={d.getUTCMonth()} today={today} onOpen={setOpenDay} />}
        {view === "year" && <YearView days={plan.days} year={d.getUTCFullYear()} today={today} series={plan.series} onMonth={(m) => go({ view: "month", date: `${d.getUTCFullYear()}-${String(m + 1).padStart(2, "0")}-01` })} />}
      </div>

      <Legend />

      {day && <DayDrawer day={day} series={plan.series} onApplyWeek={(w) => { setOpenDay(null); setApplyWeek(w); }} onClose={() => setOpenDay(null)} />}
      {applyWeek && <ApplyWeekDialog weekStart={applyWeek} onClose={() => setApplyWeek(null)} />}
    </div>
  );
}

function Legend() {
  const items = [
    ["bg-blue-200", "שידור קיים בלוח"],
    ["bg-green-200", "מתוכנן לפי תבניות וסדרות"],
    ["bg-amber-200", "אירוע (התוכנית הרגילה ממשיכה)"],
    ["bg-red-200", "יום מיוחד — התוכנית הרגילה מושהית"],
  ];
  return (
    <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
      {items.map(([c, t]) => (
        <span key={t} className="flex items-center gap-1"><span className={cn("h-3 w-3 rounded-sm", c)} />{t}</span>
      ))}
    </div>
  );
}
