"use client";

import { useEffect, useState } from "react";
import type { DayMessage, Lesson } from "@/types/messages";

const POLL_MS = 60_000;

/** One lesson's messages, re-read every minute because broadcast screens stay open for hours. Keeps the last
 *  known list when a read fails. `date` null = nothing to show. */
export function useDayMessages(date: string | null, initial: DayMessage[] = [], version = 0, lesson: Lesson = "morning"): DayMessage[] {
  const [state, setState] = useState({ key: `${date} ${lesson}`, messages: initial });
  const [first] = useState(`${date} ${lesson}`); // `initial` belongs to this one only

  useEffect(() => {
    if (!date) return;
    let stop = false;
    async function read() {
      try {
        const res = await fetch(`/api/messages/day?date=${date}&lesson=${lesson}`, { cache: "no-store" });
        if (!res.ok) return;
        const { messages } = (await res.json()) as { messages: DayMessage[] };
        if (!stop) setState({ key: `${date} ${lesson}`, messages });
      } catch { /* offline for a moment: keep what is shown */ }
    }
    read();
    const id = setInterval(read, POLL_MS);
    return () => { stop = true; clearInterval(id); };
  }, [date, lesson, version]); // a new version reads again at once, after an edit on this screen

  const key = `${date} ${lesson}`;
  return state.key === key ? state.messages : key === first ? initial : [];
}
