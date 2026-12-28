"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Maximize } from "lucide-react";
import { addDays, formatDate, isoDay, isoToIsraelSec, todayInIsrael } from "@/lib/dates";
import { slideUrl } from "@/lib/message-rules";
import { useDayMessages } from "./useDayMessages";

/** Today's date until noon in Israel, tomorrow's after it: the slides are for the next morning lesson. */
export function slidesDate(): string {
  const afternoon = isoToIsraelSec(new Date().toISOString()) >= 12 * 3600;
  return isoDay(addDays(todayInIsrael(), afternoon ? 1 : 0));
}

/** The fixed address for whoever shows the slides: always the next morning lesson's pictures, full screen.
 *  Arrow keys move between slides; the bar at the bottom hides when the mouse rests. */
export function TodaySlides() {
  const [date, setDate] = useState(slidesDate);
  const [index, setIndex] = useState(0);
  const [bar, setBar] = useState(true);
  const slides = useDayMessages(date).filter((m) => m.slideFile);
  const count = slides.length;
  const current = slides[Math.min(index, count - 1)];

  useEffect(() => {
    const id = setInterval(() => setDate(slidesDate()), 30_000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => setIndex(0), [date]);

  useEffect(() => {
    // right to left, like the lineup: left = next
    function onKey(e: KeyboardEvent) {
      if (e.key === "ArrowLeft" || e.key === " " || e.key === "PageDown") setIndex((i) => Math.min(i + 1, Math.max(count - 1, 0)));
      else if (e.key === "ArrowRight" || e.key === "PageUp") setIndex((i) => Math.max(Math.min(i, count - 1) - 1, 0));
      else return;
      e.preventDefault();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [count]);

  useEffect(() => {
    if (!bar) return;
    const id = setTimeout(() => setBar(false), 3000);
    return () => clearTimeout(id);
  }, [bar]);

  const button = "rounded p-2 hover:bg-white/20 disabled:opacity-30";
  return (
    <main className={`fixed inset-0 bg-black text-white ${bar ? "" : "cursor-none"}`} onMouseMove={() => setBar(true)}>
      {current?.slideFile ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={current.id} src={slideUrl(current.slideFile)} alt={current.title} className="h-full w-full object-contain" />
      ) : (
        <p className="flex h-full items-center justify-center text-lg text-white/60">אין שקופיות ל־{formatDate(date)}</p>
      )}
      {/* the next pictures, loaded ahead so a change is immediate */}
      <div className="hidden">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {slides.map((s) => <img key={s.id} src={slideUrl(s.slideFile!)} alt="" />)}
      </div>
      <div className={`absolute inset-x-0 bottom-0 flex items-center justify-center gap-3 bg-black/60 p-2 text-sm transition-opacity ${bar ? "opacity-100" : "pointer-events-none opacity-0"}`}>
        <button className={button} disabled={index <= 0} onClick={() => setIndex(Math.min(index, count - 1) - 1)} aria-label="הקודמת"><ChevronRight className="h-5 w-5" /></button>
        <span className="tabular-nums">{formatDate(date)} · {count ? `${Math.min(index, count - 1) + 1} מתוך ${count}` : "0"}{current ? ` · ${current.title}` : ""}</span>
        <button className={button} disabled={index >= count - 1} onClick={() => setIndex(index + 1)} aria-label="הבאה"><ChevronLeft className="h-5 w-5" /></button>
        <button className={button} onClick={() => document.documentElement.requestFullscreen?.().catch(() => {})} aria-label="מסך מלא"><Maximize className="h-5 w-5" /></button>
      </div>
    </main>
  );
}
