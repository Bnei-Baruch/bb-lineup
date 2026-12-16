import { prisma } from "@/lib/prisma";
import { buildPlan } from "@/lib/planning";
import { isoDay, monthRange, todayInIsrael, weekRange, yearRange } from "@/lib/dates";
import { PlanningView } from "@/components/planning/PlanningView";

export const dynamic = "force-dynamic";

type View = "week" | "month" | "year";

export default async function PlanningPage({ searchParams }: { searchParams: Promise<{ view?: string; date?: string }> }) {
  const sp = await searchParams;
  const view: View = sp.view === "week" || sp.view === "year" ? sp.view : "month";
  const date = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? new Date(sp.date + "T00:00:00.000Z") : todayInIsrael();
  const range = view === "week" ? weekRange(date) : view === "year" ? yearRange(date) : monthRange(date);

  let from = range.from;
  let to = range.to;
  if (view === "month") {
    // pad to whole Sunday-start weeks so the grid is complete
    from = weekRange(range.from).from;
    to = weekRange(range.to).to;
  }
  const plan = await buildPlan(prisma, from, to);
  return (
    <PlanningView
      view={view}
      date={isoDay(date)}
      today={isoDay(todayInIsrael())}
      plan={plan}
    />
  );
}
