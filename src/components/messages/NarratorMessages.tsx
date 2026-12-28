"use client";

import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { Printer } from "lucide-react";
import { DAY_NAMES, formatDate } from "@/lib/dates";
import { dowOf, LESSON_NAMES, slideUrl } from "@/lib/message-rules";
import type { Lesson } from "@/types/messages";
import { useDayMessages } from "./useDayMessages";
import { useLessons } from "./useLessons";
import { LessonTabs } from "./LessonTabs";

const SIZE_KEY = "narrator-font-px";
const MIN = 24, MAX = 96, STEP = 4;

/** The closing messages alone, in large type, for the narrator to read from. */
export function NarratorMessages({ fixedDate, fixedLesson }: { fixedDate: string | null; fixedLesson: Lesson | null }) {
  const { date, lesson, lessons, pick } = useLessons(fixedDate, fixedLesson);
  const messages = useDayMessages(date, [], 0, lesson);
  const [size, setSize] = useState(40);
  const [only, setOnly] = useState<string | null>(null); // the one message being printed

  /** Paper gets the words only: no pictures, no buttons. */
  function print(id: string | null) {
    flushSync(() => setOnly(id));
    window.print();
    setOnly(null);
  }

  useEffect(() => {
    const saved = Number(localStorage.getItem(SIZE_KEY));
    if (saved >= MIN && saved <= MAX) setSize(saved);
  }, []);
  const resize = (by: number) => setSize((s) => {
    const next = Math.min(MAX, Math.max(MIN, s + by));
    localStorage.setItem(SIZE_KEY, String(next));
    return next;
  });

  const button = "rounded-md border border-border px-4 py-2 text-lg hover:bg-accent";
  return (
    <main className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 print:static flex items-center justify-between gap-3 border-b border-border bg-background px-4 py-2">
        <h1 className="text-lg font-bold">{`הודעות לסיום · שיעור ${LESSON_NAMES[lesson]} · ${DAY_NAMES[dowOf(date)]}, ${formatDate(new Date(date + "T00:00:00.000Z"))}`}</h1>
        <div className="print:hidden"><LessonTabs lessons={lessons} value={lesson} onPick={pick} /></div>
        <div className="flex gap-2 print:hidden">
          <button className={`${button} flex items-center gap-2`} onClick={() => print(null)} disabled={messages.length === 0}><Printer className="h-5 w-5" /> הדפסה</button>
          <button className={button} onClick={() => resize(-STEP)} aria-label="הקטן">−</button>
          <button className={button} onClick={() => resize(STEP)} aria-label="הגדל">+</button>
        </div>
      </header>
      <div className="mx-auto max-w-6xl space-y-10 px-6 py-8 leading-relaxed print:space-y-4 print:py-4 print:!text-[15pt]" style={{ fontSize: size }}>
        {messages.length === 0 && <p className="text-center text-muted-foreground">אין הודעות</p>}
        {messages.map((m) => (
          <section key={m.id} className={`flex items-start gap-8 border-b border-border pb-10 last:border-0 print:pb-4 ${only && only !== m.id ? "print:hidden" : ""}`}>
            <div className="min-w-0 flex-1">
            <h2 className="mb-2 flex items-center gap-3 font-bold">
              {m.title}
              <button type="button" onClick={() => print(m.id)} aria-label={`הדפסת ${m.title}`} title="הדפסת ההודעה הזאת"
                className="rounded-md border border-border p-2 text-muted-foreground hover:bg-accent print:hidden">
                <Printer className="h-5 w-5" />
              </button>
            </h2>
            <p className="whitespace-pre-wrap">{m.text}</p>
            </div>
            {m.slideFile && (
              <a href={slideUrl(m.slideFile)} target="_blank" rel="noopener noreferrer" className="shrink-0 print:hidden">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={slideUrl(m.slideFile)} alt={`השקופית של ${m.title}`} className="w-64 rounded border border-border" />
              </a>
            )}
          </section>
        ))}
      </div>
    </main>
  );
}
