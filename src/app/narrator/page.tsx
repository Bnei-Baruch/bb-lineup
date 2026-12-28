import { isValidDay } from "@/lib/dates";
import { isLesson } from "@/lib/message-rules";
import { NarratorMessages } from "@/components/messages/NarratorMessages";

export const dynamic = "force-dynamic";

// /narrator follows the lesson on now or next; /narrator?date=YYYY-MM-DD&lesson= shows one.
export default async function NarratorPage({ searchParams }: { searchParams: Promise<{ date?: string; lesson?: string }> }) {
  const { date, lesson } = await searchParams;
  return <NarratorMessages fixedDate={isValidDay(date) ? date : null} fixedLesson={isLesson(lesson) ? lesson : null} />;
}
