"use client";

import React, { useEffect, useState } from "react";
import type { OverallState, SlotCheck, SlotCheckState, PdClip } from "@/lib/media-check";

/** Shape returned by GET /api/playout/media-check */
export interface MediaCheckData {
  applicable: boolean;
  when?: "today" | "tomorrow";
  overall?: OverallState;
  sources?: {
    playdeck: "live" | "stale" | "none";
    playdeckAgeSec: number | null;
    shidur: "live" | "unavailable";
  };
  slots?: SlotCheck[];
  extras?: PdClip[];
}

const POLL_MS = 15_000;

/** Polls the pre-lesson media check for a day (applicable for today and tomorrow). */
export function useMediaCheck(dayId: string): MediaCheckData | null {
  const [data, setData] = useState<MediaCheckData | null>(null);
  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch(`/api/playout/media-check?dayId=${encodeURIComponent(dayId)}`);
        if (!res.ok) return;
        const json: MediaCheckData = await res.json();
        if (!cancelled) setData(json);
      } catch { /* keep the last result; the banner shows its age via sources */ }
    }
    load();
    const id = setInterval(load, POLL_MS);
    return () => { cancelled = true; clearInterval(id); };
  }, [dayId]);
  return data;
}

const PROBLEM_STATES = new Set<SlotCheckState>(["missing", "duration_mismatch", "marks_mismatch", "file_problem", "ambiguous"]);

type Tone = "ok" | "warn" | "problem" | "unknown";
function toneOf(state: SlotCheckState): Tone {
  if (state === "ok") return "ok";
  if (PROBLEM_STATES.has(state)) return "problem";
  if (state === "unknown") return "unknown";
  return "warn";
}

const TONE_BADGE: Record<Tone, string> = {
  ok: "bg-green-600 text-white",
  warn: "bg-amber-500 text-white",
  problem: "bg-red-600 text-white",
  unknown: "bg-slate-400 text-white",
};
const TONE_ICON: Record<Tone, string> = { ok: "✓", warn: "!", problem: "✗", unknown: "?" };

/** Small ✓ / ✗ / ! / ? marker for a slot row; renders nothing for unchecked slots. */
export function MediaCheckBadge({ check }: { check: SlotCheck | undefined }) {
  if (!check) return null;
  const tone = toneOf(check.state);
  return (
    <span
      title={check.detail}
      className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-[10px] font-bold me-1.5 align-middle cursor-help print:hidden ${TONE_BADGE[tone]}`}
    >
      {TONE_ICON[tone]}
    </span>
  );
}

const BANNER_TONE: Record<Tone, string> = {
  ok: "border-green-300 bg-green-50 text-green-900 dark:border-green-800 dark:bg-green-950 dark:text-green-200",
  warn: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200",
  problem: "border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-200",
  unknown: "border-slate-300 bg-slate-50 text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200",
};

function sourceLine(s: NonNullable<MediaCheckData["sources"]>): string {
  const pd =
    s.playdeck === "live" ? "PlayDeck: מחובר"
    : s.playdeck === "stale" ? `PlayDeck: אין עדכון (${s.playdeckAgeSec ?? "?"} שנ׳)`
    : "PlayDeck: אין חיבור";
  const sh = s.shidur === "live" ? "פלייליסטים: זמינים" : "פלייליסטים: לא זמינים";
  return `${pd} · ${sh}`;
}

/** Day-level banner: green when everything matches, red/amber with the list of problems otherwise. */
export function MediaCheckBanner({
  data,
  labelFor,
}: {
  data: MediaCheckData | null;
  /** Display title for a slot id (the same label the table row shows). */
  labelFor: (slotId: string) => string;
}) {
  if (!data || !data.applicable || !data.overall || !data.sources) return null;
  const { overall, sources, slots = [], extras = [], when } = data;
  const prefix = when === "tomorrow" ? "מחר — " : "";
  const issues = slots.filter((s) => s.state !== "ok");

  const title =
    overall === "ok" ? "✓ כל המדיה תואמת ללינאפ"
    : overall === "problem" ? `⚠ בעיה במדיה — ${issues.filter((s) => PROBLEM_STATES.has(s.state)).length} פריטים לא תקינים`
    : overall === "warn" ? "בדיקת מדיה: יש פריטים לבדיקה"
    : sources.playdeck !== "live" && sources.shidur !== "live" ? "לא ניתן לבדוק את המדיה — אין חיבור ל-PlayDeck ולפלייליסטים"
    : "לא ניתן לאמת את כל המדיה";

  return (
    <div className={`rounded-md border px-3 py-2 text-sm print:hidden ${BANNER_TONE[overall]}`} role="status">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <span className="font-bold">{prefix}{title}</span>
        <span className="text-xs opacity-80">{sourceLine(sources)}</span>
      </div>
      {issues.length > 0 && (
        <ul className="mt-1.5 space-y-0.5 text-[13px]">
          {issues.map((s) => (
            <li key={s.slotId} className="flex items-start gap-1.5">
              <span className={`mt-0.5 inline-flex items-center justify-center w-4 h-4 rounded-full text-[10px] font-bold shrink-0 ${TONE_BADGE[toneOf(s.state)]}`}>
                {TONE_ICON[toneOf(s.state)]}
              </span>
              <span><span className="font-semibold">{labelFor(s.slotId)}</span> — {s.detail}</span>
            </li>
          ))}
        </ul>
      )}
      {extras.length > 0 && (
        <details className="mt-1.5 text-xs opacity-80">
          <summary className="cursor-pointer">קליפים נוספים בבלוק ({extras.length}) — לא מופיעים בלינאפ</summary>
          <ul className="mt-1 ps-4 list-disc" dir="ltr">
            {extras.map((c, i) => (
              <li key={`${c.blockId}-${c.number}-${i}`}>{c.block} #{c.number} — {c.name}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
