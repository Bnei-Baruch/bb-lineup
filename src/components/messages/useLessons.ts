"use client";

import { useEffect, useState } from "react";
import { addDays, isoDay, isoToIsraelSec, todayInIsrael } from "@/lib/dates";
import type { CalendarLesson, Lesson } from "@/types/messages";

interface Lessons { date: string; current: Lesson | null; lessons: CalendarLesson[] }

function beforeAnswer(): Lessons {
  const afternoon = isoToIsraelSec(new Date().toISOString()) >= 12 * 3600;
  return { date: isoDay(addDays(todayInIsrael(), afternoon ? 1 : 0)), current: "morning", lessons: [] };
}

/** The day and lesson a display screen follows. A date or lesson fixed in the address stays; otherwise
 *  the screen moves on by itself, 15 minutes after a lesson ends. */
export function useLessons(fixedDate: string | null, fixedLesson: Lesson | null) {
  const [state, setState] = useState<Lessons>(beforeAnswer);

  useEffect(() => {
    let stop = false;
    async function read() {
      try {
        const res = await fetch(`/api/messages/lessons${fixedDate ? `?date=${fixedDate}` : ""}`, { cache: "no-store" });
        if (res.ok && !stop) setState(await res.json());
      } catch { /* offline for a moment: keep what is shown */ }
    }
    read();
    const id = setInterval(read, 60_000);
    return () => { stop = true; clearInterval(id); };
  }, [fixedDate]);

  // a lesson picked by hand holds until the screen's own next move
  const [picked, setPicked] = useState<{ lesson: Lesson; on: string } | null>(null);
  const on = `${state.date} ${state.current}`;

  const date = fixedDate ?? state.date;
  const lesson: Lesson = (picked?.on === on ? picked.lesson : null) ?? fixedLesson ?? state.current ?? "morning";
  return { date, lesson, lessons: state.lessons, pick: (l: Lesson) => setPicked({ lesson: l, on }) };
}
