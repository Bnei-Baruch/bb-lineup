import { isValidDay } from "@/lib/dates";
import { NarratorMessages } from "@/components/messages/NarratorMessages";

export const dynamic = "force-dynamic";

// /narrator follows the next morning lesson; /narrator?date=YYYY-MM-DD shows one day.
export default async function NarratorPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const { date } = await searchParams;
  return <NarratorMessages fixedDate={isValidDay(date) ? date : null} />;
}
