"use client";

import { LESSONS, LESSON_NAMES } from "@/lib/message-rules";
import type { CalendarLesson, Lesson } from "@/types/messages";

/** One button per kind of lesson the day has. */
export function LessonTabs({ lessons, value, onPick }: { lessons: CalendarLesson[]; value: Lesson; onPick: (l: Lesson) => void }) {
  const shown = LESSONS.filter((l) => l === value || lessons.length === 0 || lessons.some((x) => x.lesson === l));
  return (
    <div className="flex flex-wrap gap-1" role="group" aria-label="איזה שיעור">
      {shown.map((l) => (
        <button key={l} type="button" aria-pressed={l === value} onClick={() => onPick(l)}
          title={lessons.filter((x) => x.lesson === l).map((x) => `${x.start} ${x.title}`).join("\n")}
          className={`rounded-md border px-3 py-1 text-sm ${l === value ? "border-blue-600 bg-blue-600 text-white" : "border-current/30 opacity-80"}`}>
          {LESSON_NAMES[l]}
        </button>
      ))}
    </div>
  );
}
