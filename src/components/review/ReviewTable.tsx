"use client";

import { cloneElement, Fragment, isValidElement, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, ChevronLeft, ChevronRight, Copy } from "lucide-react";
import { useAuth } from "@/components/providers/KeycloakProvider";
import { addDays, weekStartParam, parseWeekParam } from "@/lib/dates";
import { formatDurationSec } from "@/lib/time";
import {
  CENSORSHIP_LABELS,
  type ReviewColumn,
  type ReviewLinks,
  type ReviewMarkView,
  type ReviewPartN,
  type ReviewSegment,
  type WeekReview,
} from "@/types/review";

// ─── helpers ─────────────────────────────────────────────────────────────────

const BORDER = "border-blue-300";
const CELL = `border ${BORDER} px-1 py-1.5 text-center align-middle text-[13px] text-slate-700`;
const LABEL = `border ${BORDER} bg-slate-100 px-1 py-1 md:px-2 text-center align-middle text-[13px] font-semibold text-blue-900`;
const PART = `border ${BORDER} bg-yellow-100 px-1 py-1 text-center align-middle text-sm font-bold text-blue-900`;

// Fixed zone so server-rendered and client-rendered text are identical (no hydration mismatch).
const TZ = "Asia/Jerusalem";
const stampFmt = new Intl.DateTimeFormat("he-IL", { timeZone: TZ, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

function stamp(m: ReviewMarkView | null): string | null {
  if (!m) return null;
  return `${m.markedBy} · ${stampFmt.format(new Date(m.markedAt))}`;
}

function Stamp({ m }: { m: ReviewMarkView | null }) {
  const s = stamp(m);
  if (!s) return null;
  return (
    <div className="mt-0.5 text-[10px] leading-tight text-slate-500">
      {m?.inherited && <div className="font-semibold text-slate-700">נבדק בעבר</div>}
      {s}
    </div>
  );
}

function Links({ links }: { links: ReviewLinks }) {
  const items: [string, string | null | undefined][] = [
    ["מאמר", links.article],
    ["וידאו", links.video],
    ["תמליל", links.transcript],
  ];
  const shown = items.filter(([, url]) => url);
  if (shown.length === 0) return <span className="text-slate-400">—</span>;
  return (
    <div className="flex flex-wrap items-center justify-center gap-1">
      {shown.map(([label, url]) => (
        <span key={label} className="inline-flex items-stretch rounded bg-blue-100 text-xs text-blue-700">
          <a href={url!} target="_blank" rel="noreferrer" className="flex items-center rounded-r px-2 py-1.5 hover:bg-blue-200 hover:text-blue-800 md:px-1.5 md:py-0.5">
            {label}
          </a>
          <CopyLink url={url!} label={label} />
        </span>
      ))}
    </div>
  );
}

/** navigator.clipboard exists only on https/localhost, so plain-http access needs the textarea fallback. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.readOnly = true; // no on-screen keyboard on phones
    area.style.cssText = "position:fixed;top:0;opacity:0";
    document.body.appendChild(area);
    area.select();
    area.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

function CopyLink({ url, label }: { url: string; label: string }) {
  const [result, setResult] = useState<"copied" | "failed" | null>(null);
  useEffect(() => {
    if (!result) return;
    const t = setTimeout(() => setResult(null), 2000);
    return () => clearTimeout(t);
  }, [result]);
  const title = `העתקת הקישור: ${label}`;

  return (
    <button type="button" title={title} aria-label={title}
      onClick={async () => setResult((await copyText(new URL(url, window.location.href).href)) ? "copied" : "failed")}
      className="relative flex min-w-8 items-center justify-center rounded-l border-r border-blue-300 px-1.5 hover:bg-blue-200 hover:text-blue-800 md:min-w-0 md:px-1">
      {result === "copied" ? <Check className="h-3.5 w-3.5 text-green-700" /> : <Copy className="h-3.5 w-3.5" />}
      <span role="status" className={result ? `absolute bottom-full left-1/2 z-40 mb-1 -translate-x-1/2 whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-semibold text-white ${result === "copied" ? "bg-green-700" : "bg-red-700"}` : "sr-only"}>
        {result === "copied" ? "הועתק" : result === "failed" ? "ההעתקה נכשלה" : ""}
      </span>
    </button>
  );
}

const btn = "rounded-md border px-3 py-1.5 text-sm md:px-2 md:py-0.5 md:text-xs font-medium transition-colors disabled:cursor-default";

// ─── main component ──────────────────────────────────────────────────────────

export function ReviewTable({ initial }: { initial: WeekReview }) {
  const { canReview, userName } = useAuth();
  const router = useRouter();
  const [week, setWeek] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  // Phones show one day at a time; `sel` is the visible column key (desktop shows all columns).
  const [sel, setSel] = useState(initial.columns.find((c) => c.prepared)?.key ?? initial.columns[0].key);
  useEffect(() => {
    const now = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Jerusalem" }));
    const today = initial.columns.find((c) => c.sessionIndex === 0 && c.dayOfWeek === now.getDay() && c.date === `${String(now.getDate()).padStart(2, "0")}.${String(now.getMonth() + 1).padStart(2, "0")}.${now.getFullYear()}`);
    if (today) setSel(today.key);
  }, [initial]);

  const markedBy = userName ?? "";

  function patchColumn(key: string, fn: (c: ReviewColumn) => ReviewColumn) {
    setWeek((w) => {
      const columns = w.columns.map((c) => (c.key === key ? fn(c) : c));
      return { ...w, columns, hasOpenChanges: columns.some((c) => c.changes.length > 0) };
    });
  }

  async function putMark(col: ReviewColumn, body: Record<string, unknown>): Promise<ReviewMarkView | null | undefined> {
    setError(null);
    try {
      const res = await fetch("/api/review/marks", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dayId: col.dayId, markedBy, ...body }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        if (res.status === 409) router.refresh();
        throw new Error(err?.error ?? "שמירה נכשלה");
      }
      return (await res.json()).mark as ReviewMarkView | null;
    } catch (e) {
      setError(e instanceof Error ? e.message : "שמירה נכשלה");
      return undefined;
    }
  }

  const withApproval = (c: ReviewColumn, part: number, mark: ReviewMarkView | null): ReviewColumn => ({
    ...c, approvals: c.approvals.map((a) => (a.part === part ? { ...a, mark } : a)),
  });
  async function setContent(col: ReviewColumn, part: number, status: "approved" | "rejected") {
    const seenChangeIds = col.changes.filter((c) => c.part === part).map((c) => c.id);
    const mark = await putMark(col, { kind: "content", part, action: "toggle", status, seenChangeIds });
    if (mark === undefined) return;
    patchColumn(col.key, (c) => ({
      ...withApproval(c, part, mark),
      changes: mark?.status === "approved" ? c.changes.filter((x) => x.part !== part) : c.changes,
    }));
  }
  async function setContentNote(col: ReviewColumn, part: number, note: string) {
    const mark = await putMark(col, { kind: "content", part, action: "set", status: "rejected", note });
    if (mark !== undefined) patchColumn(col.key, (c) => withApproval(c, part, mark));
  }
  async function setCensorship(col: ReviewColumn, part: number, status: string) {
    const mark = await putMark(col, { kind: "censorship", part, status: status || null });
    if (mark === undefined) return;
    patchColumn(col.key, (c) => (part === 1 && c.part1
      ? { ...c, part1: { ...c.part1, censorship: mark } }
      : { ...c, otherParts: c.otherParts.map((p) => (p.part === part ? { ...p, censorship: mark } : p)) }));
  }
  async function setTechnical(col: ReviewColumn, checked: boolean, note?: string) {
    const mark = await putMark(col, { kind: "technical", part: 1, checked, note });
    if (mark !== undefined) patchColumn(col.key, (c) => (c.part1 ? { ...c, part1: { ...c.part1, technical: mark } } : c));
  }
  async function saveHosts(col: ReviewColumn, part: number, names: string) {
    setError(null);
    const res = await fetch("/api/review/hosts", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dayId: col.dayId, part, names }),
    });
    if (!res.ok) setError((await res.json().catch(() => null))?.error ?? "שמירת השמות נכשלה");
    else patchColumn(col.key, (c) => (part === 1 && c.part1
      ? { ...c, part1: { ...c.part1, hostNames: names.trim() } }
      : { ...c, otherParts: c.otherParts.map((p) => (p.part === part ? { ...p, hostNames: names.trim() } : p)) }));
  }

  const cols = week.columns;
  // part 2 always has its rows; higher parts appear when any day of the week has them
  const partNumbers = Array.from(new Set([2, ...cols.flatMap((c) => c.otherParts.map((p) => p.part))])).sort((a, b) => a - b);
  const hasHosts = (n: number) => n === 2 || cols.some((c) => c.otherParts.some((p) => p.part === n && p.hostSlotIds.length > 0));
  // part 1 gets a hosts row only in a week where some session has hosts in its first part (e.g. Saturday afternoon)
  const hasPart1Hosts = cols.some((c) => (c.part1?.hostSlotIds.length ?? 0) > 0);
  const approvalParts = [1, ...partNumbers];
  // an approval per part + 9 rows of part 1 (10 with hosts) + 6 per later part (5 without hosts) + the two summary rows
  const bodyRows = approvalParts.length + 9 + (hasPart1Hosts ? 1 : 0) + partNumbers.reduce((a, n) => a + (hasHosts(n) ? 6 : 5), 0) + 2;
  const prev = weekStartParam(addDays(parseWeekParam(week.weekStart), -7));
  const next = weekStartParam(addDays(parseWeekParam(week.weekStart), 7));

  return (
    <main dir="rtl" className="mx-auto max-w-[1700px] px-2 py-3 md:px-3 md:py-4">
      <style dangerouslySetInnerHTML={{ __html: `@media (max-width: 767px){ [data-col]:not([data-col="${sel}"]){display:none} }` }} />
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <Link href={`/review/${prev}`} className="order-2 inline-flex items-center gap-1 rounded-full border border-blue-300 bg-blue-50 px-3 py-1.5 text-sm font-semibold text-blue-800 hover:bg-blue-100 md:order-none md:px-4">
          <ChevronRight className="h-4 w-4" /> שבוע קודם
        </Link>
        <div className="order-1 w-full text-center md:order-none md:w-auto">
          <h1 className="text-lg font-bold text-blue-900 md:text-2xl">בדיקה שבועית · <span className="tabular-nums">{week.rangeLabel}</span></h1>
          <div className="text-xs text-slate-500">
            תחילה <span className="tabular-nums">{week.startTime}</span> · יעד סיום <span className="tabular-nums">{week.targetEnd}</span>
            {!canReview && " · צפייה בלבד"}
          </div>
        </div>
        <Link href={`/review/${next}`} className="order-3 inline-flex items-center gap-1 rounded-full border border-blue-300 bg-blue-50 px-3 py-1.5 text-sm font-semibold text-blue-800 hover:bg-blue-100 md:order-none md:px-4">
          שבוע הבא <ChevronLeft className="h-4 w-4" />
        </Link>
      </div>

      {week.hasOpenChanges && (
        <div className="mb-3 rounded-md border border-orange-300 bg-orange-100 px-3 py-1.5 text-center text-sm font-semibold text-orange-800">
          בשבוע זה יש שינויים בשיעורים שטרם אושרו מחדש
        </div>
      )}
      {error && <div className="mb-3 rounded-md border border-red-300 bg-red-100 px-3 py-1.5 text-center text-sm text-red-700">{error}</div>}

      <div className="mb-2 flex gap-1 overflow-x-auto pb-1 md:hidden" role="tablist" aria-label="בחירת יום">
        {cols.map((c) => (
          <button key={c.key} role="tab" aria-selected={sel === c.key} onClick={() => setSel(c.key)}
            className={`relative shrink-0 rounded-lg border px-3 py-1.5 text-center text-sm font-semibold ${sel === c.key ? "border-blue-700 bg-blue-700 text-white" : "border-blue-300 bg-blue-50 text-blue-900"}`}>
            <div className="leading-tight">{c.title}</div>
            <div className="text-[11px] font-normal tabular-nums leading-tight">{c.date.slice(0, 5)}</div>
            {c.changes.length > 0 && <span className="absolute -top-1 -left-1 h-2.5 w-2.5 rounded-full bg-orange-500" aria-label="יש שינויים" />}
          </button>
        ))}
      </div>

      <table className="w-full table-fixed border-separate border-spacing-x-0 border-spacing-y-0 md:border-spacing-x-1.5">
        <thead>
          <tr>
            <th className="sticky top-12 z-30 w-24 bg-white md:w-[7.5rem]" />
            {cols.map((c) => (
              <th key={c.key} data-col={c.key} scope="col" className={`sticky top-12 z-30 rounded-t-lg border ${BORDER} bg-blue-100 px-1 py-2 text-center text-blue-900 shadow-sm`}>
                <div className="text-base font-bold leading-tight">{c.title}</div>
                <div className="text-[13px] font-normal tabular-nums">{c.date}</div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {/* content approval, one row per part */}
          {approvalParts.map((n, i) => (
            <Row key={n} label={<>בדיקה ואישור<div className="text-[11px] font-normal">חלק {n}</div></>} cols={cols} rowSpanFor={i === 0 ? bodyRows : undefined}
              cell={(c) => {
                const approval = c.approvals.find((a) => a.part === n);
                if (!approval) return null;
                const m = approval.mark;
                const changed = c.changes.some((x) => x.part === n);
                const tone = m?.status === "approved" ? "bg-green-300" : m?.status === "rejected" ? "bg-red-300" : "";
                return (
                  <td key={c.key} className={`${CELL} ${tone}`}>
                    <div className="flex flex-col items-center gap-1">
                      <button disabled={!canReview} onClick={() => setContent(c, n, "approved")}
                        className={`${btn} ${m?.status === "approved" ? "border-green-700 bg-green-700 text-white" : "border-blue-300 bg-white text-blue-800 hover:bg-blue-50"}`}>מאושר</button>
                      <button disabled={!canReview} onClick={() => setContent(c, n, "rejected")}
                        className={`${btn} ${m?.status === "rejected" ? "border-red-700 bg-red-700 text-white" : "border-blue-300 bg-white text-blue-800 hover:bg-blue-50"}`}>לא מאושר</button>
                      {m?.status === "rejected" && (
                        <NoteBox key={m.markedAt} value={m.note ?? ""} disabled={!canReview} onSave={(v) => setContentNote(c, n, v)} />
                      )}
                      {!m?.status && (m?.stale || changed) && <div className="text-[11px] font-semibold text-orange-700">השיעור השתנה, יש לבדוק שוב</div>}
                      {!m?.status && m?.note && (
                        <div className="w-full">
                          <div className="text-[11px] font-semibold text-slate-600">הערות קודמות</div>
                          <textarea readOnly dir="rtl" rows={3} value={m.note} className="w-full resize-y rounded-md border border-slate-300 bg-slate-50 px-1 py-0.5 text-base text-slate-700 md:text-xs" />
                          <Stamp m={m} />
                        </div>
                      )}
                      {m?.status && <Stamp m={m} />}
                    </div>
                  </td>
                );
              }}
            />
          ))}

          {/* part 1 */}
          <Row label="חלק 1" cols={cols} labelClass={PART} cellClass={PART} cell={(c) => c.part1 && <td key={c.key} className={PART}>{c.part1.title ?? "חלק 1"}</td>} />
          <Row label="מאמר" cols={cols} cell={(c) => c.part1 && (
            <td key={c.key} className={`${CELL} text-sm font-medium`}>
              <div>{c.part1.articleName ?? "—"}</div>
              {c.part1.articlePage && <div>{c.part1.articlePage}</div>}
              {c.part1.articleDate && <div className="tabular-nums">{c.part1.articleDate}</div>}
            </td>
          )} />
          <Row label="קריאת מאמר" cols={cols} cell={(c) => c.part1 && <Cell key={c.key} v={c.part1.readingDur} />} />
          <Row label="שיעור מוקלט" cols={cols} cell={(c) => c.part1 && <Cell key={c.key} v={c.part1.recordedDur} note={c.part1.recordedCount > 1 ? `${c.part1.recordedCount} חלקים` : null} segments={c.part1.segments} />} />
          {hasPart1Hosts && (
            <Row label="מנחים" cols={cols} cell={(c) => c.part1 && c.part1.hostSlotIds.length > 0 && (
              <td key={c.key} className={CELL}>
                <HostInput key={c.part1.hostNames} value={c.part1.hostNames} disabled={!canReview} onSave={(v) => saveHosts(c, 1, v)} />
                <div className="mt-0.5 tabular-nums">{c.part1.hostTotal ?? <span className="text-slate-300">—</span>}</div>
              </td>
            )} />
          )}
          <Row label="קישורים" cols={cols} cell={(c) => c.part1 && <td key={c.key} className={CELL}><Links links={c.part1.links} /></td>} />
          <Row label="בדיקה ואישור - צנזורה" cols={cols} cell={(c) => c.part1 && <CensorCell key={c.key} col={c} part={1} mark={c.part1.censorship} disabled={!canReview} onChange={setCensorship} />} />
          <Row label={<>בדיקה<div className="text-[11px] font-normal">סאונד, וידאו, סנכרון, מקורות</div></>} cols={cols}
            cell={(c) => c.part1 && (
              <td key={c.key} className={`${CELL} ${c.part1.technical?.checked ? "bg-green-300" : ""}`}>
                <label className="inline-flex items-center gap-1 rounded-md border border-blue-300 bg-white px-3 py-1.5 text-sm font-medium text-blue-800 md:px-2 md:py-0.5 md:text-xs">
                  <input type="checkbox" disabled={!canReview} checked={!!c.part1.technical?.checked} onChange={(e) => setTechnical(c, e.target.checked)} />
                  נבדק
                </label>
                {c.part1.technical?.checked && (
                  <>
                    <NoteBox key={c.part1.technical.markedAt} value={c.part1.technical.note ?? ""} disabled={!canReview} onSave={(v) => setTechnical(c, true, v)} />
                    <Stamp m={c.part1.technical} />
                  </>
                )}
              </td>
            )} />
          <Row label="סדנת סיכום" cols={cols} cell={(c) => c.part1 && <Cell key={c.key} v={c.part1.workshopDur} note={c.part1.workshopCount > 1 ? `${c.part1.workshopCount} סדנאות` : null} />} />

          {/* parts 2 and up */}
          {partNumbers.map((n) => {
            const of = (c: ReviewColumn): ReviewPartN | undefined => c.otherParts.find((p) => p.part === n);
            return (
              <Fragment key={n}>
                <Row label={`חלק ${n}`} cols={cols} labelClass={PART} cell={(c) => { const p = of(c); return p && <td key={c.key} className={PART}>{p.title ?? `חלק ${n}`}</td>; }} />
                <Row label="מקור" cols={cols} cell={(c) => { const p = of(c); return p && <Cell key={c.key} v={p.source} small />; }} />
                {hasHosts(n) && (
                  <Row label="מנחים" cols={cols} cell={(c) => {
                    const p = of(c);
                    return p && (n === 2 || p.hostSlotIds.length > 0) && (
                      <td key={c.key} className={CELL}>
                        <HostInput key={p.hostNames} value={p.hostNames} disabled={!canReview || p.hostSlotIds.length === 0} onSave={(v) => saveHosts(c, n, v)} />
                        <div className="mt-0.5 tabular-nums">{p.hostTotal ?? <span className="text-slate-300">—</span>}</div>
                      </td>
                    );
                  }} />
                )}
                <Row label="שיעור מוקלט" cols={cols} cell={(c) => { const p = of(c); return p && <Cell key={c.key} v={p.recordedDur} note={p.recordedCount > 1 ? `${p.recordedCount} חלקים` : null} segments={p.segments} />; }} />
                <Row label="קישורים" cols={cols} cell={(c) => { const p = of(c); return p && <td key={c.key} className={CELL}><Links links={p.links} /></td>; }} />
                <Row label="בדיקה ואישור - צנזורה" cols={cols} cell={(c) => { const p = of(c); return p && <CensorCell key={c.key} col={c} part={n} mark={p.censorship} disabled={!canReview} onChange={setCensorship} />; }} />
                {n === 2 && <Row label="סה״כ מנחים + מוקלט" cols={cols} cell={(c) => c.prepared && <Cell key={c.key} v={c.hostsPlusRecordedDur} />} />}
              </Fragment>
            );
          })}

          {/* summary */}
          <Row label="שעת סיום" cols={cols} last cell={(c) => c.prepared && (
            <td key={c.key} className={`${CELL} rounded-b-lg`}>
              <div className="font-semibold tabular-nums">{c.endTime}</div>
              {c.overSec != null && c.overSec !== 0 && (
                <div className={`text-xs font-semibold tabular-nums ${c.overSec > 0 ? "text-red-600" : "text-orange-600"}`}>
                  {c.overSec > 0 ? `חריגה ${formatDurationSec(c.overSec)}` : `חסר ${formatDurationSec(-c.overSec)}`}
                </div>
              )}
              {c.overSec === 0 && <div className="text-xs font-semibold text-green-700">בדיוק</div>}
            </td>
          )} />
        </tbody>
      </table>
    </main>
  );
}

// ─── small pieces ────────────────────────────────────────────────────────────

/** One table row: a label cell + one cell per column. An unprepared column renders a single rowSpan placeholder in the first row only. */
function Row({ label, cols, cell, labelClass, rowSpanFor, last }: {
  label: React.ReactNode;
  cols: ReviewColumn[];
  cell: (c: ReviewColumn) => React.ReactNode;
  labelClass?: string;
  cellClass?: string;
  rowSpanFor?: number;
  last?: boolean;
}) {
  return (
    <tr>
      <th scope="row" className={`${labelClass ?? LABEL} ${last ? "rounded-b-lg" : ""}`}>{label}</th>
      {cols.map((c) => {
        if (!c.prepared) {
          return rowSpanFor ? (
            <td key={c.key} data-col={c.key} rowSpan={rowSpanFor} className={`border ${BORDER} bg-slate-50 px-2 text-center align-middle text-sm font-semibold text-slate-400`}>
              עדיין לא הוכן ליינאפ
            </td>
          ) : <Fragment key={c.key} />;
        }
        // prepared column, but this part is missing → empty cell keeps the grid aligned
        const el = cell(c);
        if (isValidElement(el)) return cloneElement(el as React.ReactElement<{ "data-col"?: string }>, { "data-col": c.key });
        return <td key={c.key} data-col={c.key} className={`${CELL} bg-slate-50 text-slate-300`}>—</td>;
      })}
    </tr>
  );
}

function Cell({ v, small, note, segments, "data-col": dataCol }: { v: string | null | undefined; small?: boolean; note?: string | null; segments?: ReviewSegment[]; "data-col"?: string }) {
  return (
    <td data-col={dataCol} className={`${CELL} whitespace-pre-line tabular-nums ${small ? "text-xs" : "text-sm font-semibold"}`}>
      {v ?? <span className="text-slate-300">—</span>}
      {v && note && <div className="text-[11px] font-normal text-slate-500">{note}</div>}
      {segments?.map((s, i) => (
        <div key={i} className="mt-0.5 text-[11px] font-semibold leading-tight text-indigo-700">
          {s.label && <div>{s.label}</div>}
          {s.range && <div dir="ltr">{s.range}</div>}
        </div>
      ))}
    </td>
  );
}

function CensorCell({ col, part, mark, disabled, onChange, "data-col": dataCol }: {
  col: ReviewColumn; part: number; mark: ReviewMarkView | null; disabled: boolean; "data-col"?: string;
  onChange: (c: ReviewColumn, part: number, status: string) => void;
}) {
  const tone = mark?.status === "approved" ? "bg-green-300" : mark?.status === "progress" ? "bg-orange-300" : mark?.status === "edited" ? "bg-violet-300" : "";
  return (
    <td data-col={dataCol} className={`${CELL} ${tone}`}>
      <select disabled={disabled} value={mark?.status ?? ""} onChange={(e) => onChange(col, part, e.target.value)}
        className="w-full rounded-md border border-blue-300 bg-white px-1 py-1.5 text-base text-blue-900 md:py-0.5 md:text-xs">
        <option value="">לא נבחר</option>
        {Object.entries(CENSORSHIP_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      <Stamp m={mark} />
    </td>
  );
}

/** Shows an explicit save button as soon as the text differs from what's saved (blur also saves). */
function SaveButton({ dirty, onClick }: { dirty: boolean; onClick: () => void }) {
  if (!dirty) return null;
  return (
    <div className="mt-0.5 flex items-center justify-center gap-1">
      <span className="text-[10px] font-semibold text-orange-700">לא נשמר</span>
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={onClick}
        className="rounded-md border border-blue-600 bg-blue-600 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-700 md:px-2 md:py-0.5 md:text-[11px]">
        שמור
      </button>
    </div>
  );
}

function NoteBox({ value, disabled, onSave }: { value: string; disabled: boolean; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  const dirty = v !== value;
  return (
    <>
      <textarea dir="rtl" rows={2} disabled={disabled} value={v} placeholder="הערות" onChange={(e) => setV(e.target.value)}
        onBlur={() => dirty && onSave(v)}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && dirty) onSave(v); }}
        className="mt-1 w-full resize-y rounded-md border border-blue-300 bg-white px-1 py-0.5 text-base text-slate-700 md:text-xs" />
      {!disabled && <SaveButton dirty={dirty} onClick={() => onSave(v)} />}
    </>
  );
}

function HostInput({ value, disabled, onSave }: { value: string; disabled: boolean; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  const dirty = v.trim() !== value;
  return (
    <>
      <input dir="rtl" disabled={disabled} value={v} placeholder="שמות המנחים" onChange={(e) => setV(e.target.value)}
        onBlur={() => dirty && onSave(v)}
        onKeyDown={(e) => { if (e.key === "Enter" && dirty) onSave(v); }}
        className="w-full rounded-md border border-blue-300 bg-white px-1 py-1 text-center text-base text-blue-900 disabled:bg-transparent disabled:border-transparent md:py-0.5 md:text-xs" />
      {!disabled && <SaveButton dirty={dirty} onClick={() => onSave(v)} />}
    </>
  );
}
