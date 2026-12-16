import { notFound } from "next/navigation";
import { isValidDay } from "@/lib/dates";
import { loadWeekReview } from "@/lib/review";
import { ReviewTable } from "@/components/review/ReviewTable";

export const dynamic = "force-dynamic";

export default async function ReviewPage({ params }: { params: Promise<{ weekStart: string }> }) {
  const { weekStart } = await params;
  if (!isValidDay(weekStart)) notFound();
  const week = await loadWeekReview(weekStart);
  // key resets the client state when navigating between weeks
  return <ReviewTable key={week.weekStart} initial={week} />;
}
