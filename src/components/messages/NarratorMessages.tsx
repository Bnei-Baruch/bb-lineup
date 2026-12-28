"use client";

import { useEffect, useState } from "react";
import { DAY_NAMES, formatDate } from "@/lib/dates";
import { dowOf, slideUrl } from "@/lib/message-rules";
import { useDayMessages } from "./useDayMessages";
import { slidesDate } from "./TodaySlides";

const SIZE_KEY = "narrator-font-px";
const MIN = 24, MAX = 96, STEP = 4;

/** The closing messages alone, in large type, for the narrator to read from. */
export function NarratorMessages({ fixedDate }: { fixedDate: string | null }) {
  const [auto, setAuto] = useState(slidesDate);
  const date = fixedDate ?? auto;
  const messages = useDayMessages(date);
  const [size, setSize] = useState(40);

  useEffect(() => {
    const id = setInterval(() => setAuto(slidesDate()), 30_000);
    return () => clearInterval(id);
  }, []);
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
      <header className="sticky top-0 flex items-center justify-between gap-3 border-b border-border bg-background px-4 py-2">
        <h1 className="text-lg font-bold">{`הודעות לסיום · ${DAY_NAMES[dowOf(date)]}, ${formatDate(new Date(date + "T00:00:00.000Z"))}`}</h1>
        <div className="flex gap-2">
          <button className={button} onClick={() => resize(-STEP)} aria-label="הקטן">−</button>
          <button className={button} onClick={() => resize(STEP)} aria-label="הגדל">+</button>
        </div>
      </header>
      <div className="mx-auto max-w-6xl space-y-10 px-6 py-8 leading-relaxed" style={{ fontSize: size }}>
        {messages.length === 0 && <p className="text-center text-muted-foreground">אין הודעות</p>}
        {messages.map((m) => (
          <section key={m.id} className="flex items-start gap-8 border-b border-border pb-10 last:border-0">
            <div className="min-w-0 flex-1">
            <h2 className="mb-2 font-bold">{m.title}</h2>
            <p className="whitespace-pre-wrap">{m.text}</p>
            </div>
            {m.slideFile && (
              <a href={slideUrl(m.slideFile)} target="_blank" rel="noopener noreferrer" className="shrink-0">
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
