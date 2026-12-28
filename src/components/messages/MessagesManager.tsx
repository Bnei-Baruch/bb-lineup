"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowDown, ArrowUp, Image as ImageIcon, Pencil, Plus, Trash2 } from "lucide-react";
import { useAuth } from "@/components/providers/KeycloakProvider";
import { authHeaders } from "@/lib/keycloak-token";
import { DAY_NAMES, isoDay, todayInIsrael } from "@/lib/dates";
import { appliesOn, CLOSING_ITEM, LESSONS, LESSON_NAMES, slideUrl, type MessageInput } from "@/lib/message-rules";
import type { CalendarDay, Lesson, MessageDto } from "@/types/messages";
import { Button } from "@/components/ui/button";
import { MessageForm } from "./MessageForm";

const DAY_LETTERS = ["א", "ב", "ג", "ד", "ה", "ו", "ש"];
const lessonsText = (l: Lesson[]) => (l.length === LESSONS.length ? "כל השיעורים" : l.map((x) => LESSON_NAMES[x]).join(", "));
const short = (date: string) => { const [, m, d] = date.split("-").map(Number); return `${d}.${m}`; };
const daysText = (days: number[]) => (days.length === 7 ? "כל יום" : days.map((d) => DAY_LETTERS[d]).join(", "));

async function call<T>(url: string, method = "GET", body?: unknown): Promise<{ data: T | null; error: string | null }> {
  try {
    const res = await fetch(url, {
      method, cache: "no-store",
      headers: { ...(await authHeaders()), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    return res.ok ? { data, error: null } : { data: null, error: data?.error ?? "הפעולה נכשלה" };
  } catch {
    return { data: null, error: "אין חיבור לשרת, כדאי לנסות שוב" };
  }
}

/** The first day from today on which this message shows, for the date example in the form. */
function sampleDate(m: MessageInput, today: string): string {
  let t = Date.parse((m.startDate > today ? m.startDate : today) + "T00:00:00.000Z");
  for (let i = 0; i < 60; i++, t += 86400000) {
    const date = isoDay(new Date(t));
    if (appliesOn(m, date)) return date;
  }
  return m.startDate || today;
}

export function MessagesManager() {
  const { canEditMessages } = useAuth();
  const today = isoDay(todayInIsrael());
  const [messages, setMessages] = useState<MessageDto[] | null>(null);
  const [days, setDays] = useState<CalendarDay[]>([]);
  const [editing, setEditing] = useState<string | null>(null); // a message id, or "new"
  const [showEnded, setShowEnded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [list, cal] = await Promise.all([
      call<{ messages: MessageDto[] }>("/api/messages"),
      call<{ days: CalendarDay[] }>("/api/messages/calendar"),
    ]);
    if (list.data) setMessages(list.data.messages);
    if (cal.data) setDays(cal.data.days);
    setError(list.error ?? cal.error);
  }, []);
  useEffect(() => { if (canEditMessages) load(); }, [canEditMessages, load]);

  if (!canEditMessages) return <p className="p-6 text-center text-muted-foreground">אין לך הרשאה לערוך הודעות ושקופיות</p>;

  async function save(id: string | null, value: MessageInput) {
    const { error } = await call(id ? `/api/messages/${id}` : "/api/messages", id ? "PUT" : "POST", value);
    if (error) return error;
    setEditing(null);
    await load();
    return null;
  }

  async function remove(m: MessageDto) {
    if (!window.confirm(`למחוק את "${m.title}"?`)) return;
    const { error } = await call(`/api/messages/${m.id}`, "DELETE");
    if (error) setError(error); else await load();
  }

  const all = messages ?? [];
  const ended = all.filter((m) => m.endDate < today);
  const current = all.filter((m) => m.endDate >= today);

  async function move(id: string, by: -1 | 1) {
    const from = current.findIndex((m) => m.id === id), to = from + by;
    if (to < 0 || to >= current.length) return;
    const next = [...current];
    [next[from], next[to]] = [next[to], next[from]];
    const { data, error } = await call<{ messages: MessageDto[] }>("/api/messages/reorder", "POST", { ids: [...next, ...ended].map((m) => m.id) });
    if (error) { setError(error); return; }
    if (data) setMessages(data.messages);
    load();
  }

  const empty: MessageInput = { title: "", text: "", slideFile: null, daysOfWeek: [], startDate: today, endDate: today, skipDates: [], lessons: ["morning"] };
  const missing = days.filter((d) => d.lineup === "missing" && d.messages.some((m) => m.lessons.includes("morning")));

  function row(m: MessageDto, i: number, list: MessageDto[]) {
    if (editing === m.id) {
      return <li key={m.id}><MessageForm initial={m} sampleDate={sampleDate(m, today)} onSave={(v) => save(m.id, v)} onCancel={() => setEditing(null)} /></li>;
    }
    const isCurrent = list === current;
    return (
      <li key={m.id} className="flex gap-3 rounded-lg border border-border bg-card p-3">
        {m.slideFile ? (
          <a href={slideUrl(m.slideFile)} target="_blank" rel="noopener noreferrer" className="shrink-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={slideUrl(m.slideFile)} alt={`השקופית של ${m.title}`} className="h-16 w-28 rounded border border-border object-cover" />
          </a>
        ) : (
          <div className="flex h-16 w-28 shrink-0 items-center justify-center rounded border border-dashed border-border text-xs text-muted-foreground">בלי שקופית</div>
        )}
        <div className="min-w-0 flex-1">
          <div className="font-medium">{m.title}</div>
          <div className="text-xs text-muted-foreground tabular-nums">
            {lessonsText(m.lessons)} · {daysText(m.daysOfWeek)} · {m.startDate === m.endDate ? short(m.startDate) : `${short(m.startDate)} עד ${short(m.endDate)}`}
            {m.skipDates.length > 0 && ` · לא ב־${m.skipDates.map(short).join(", ")}`}
          </div>
          <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{m.text || "בלי טקסט לקריין"}</p>
        </div>
        <div className="flex shrink-0 flex-col gap-1 sm:flex-row">
          {isCurrent && <>
            <Button variant="ghost" size="icon-sm" disabled={i === 0} onClick={() => move(m.id, -1)} aria-label="הזז למעלה"><ArrowUp /></Button>
            <Button variant="ghost" size="icon-sm" disabled={i === list.length - 1} onClick={() => move(m.id, 1)} aria-label="הזז למטה"><ArrowDown /></Button>
          </>}
          <Button variant="ghost" size="icon-sm" onClick={() => setEditing(m.id)} aria-label="עריכה"><Pencil /></Button>
          <Button variant="ghost" size="icon-sm" onClick={() => remove(m)} aria-label="מחיקה"><Trash2 /></Button>
        </div>
      </li>
    );
  }

  return (
    <main className="mx-auto max-w-6xl space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold">הודעות ושקופיות</h1>
          <p className="text-sm text-muted-foreground">{`מופיעות לבד ב"${CLOSING_ITEM}" של כל שיעור שנבחר, לפי היום והתאריך`}</p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/narrator" target="_blank" className="text-sm text-blue-600 hover:underline">דף הקריין</Link>
          <Link href="/slides/today" target="_blank" className="text-sm text-blue-600 hover:underline">השקופיות של השיעור הקרוב</Link>
          <Button onClick={() => setEditing("new")}><Plus /> הודעה חדשה</Button>
        </div>
      </div>

      {error && <p role="alert" className="rounded-md border border-red-300 bg-red-100 px-3 py-2 text-sm text-red-700">{error}</p>}
      {missing.length > 0 && (
        <p className="flex items-start gap-2 rounded-md border border-orange-300 bg-orange-100 px-3 py-2 text-sm text-orange-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{`יש הודעות, אבל אין בליינאפ של שיעור הבוקר "${CLOSING_ITEM}": `}{missing.map((d) => `${DAY_NAMES[d.dow]} ${short(d.date)}`).join(", ")}</span>
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="space-y-2">
          {editing === "new" && <MessageForm initial={empty} sampleDate={today} onSave={(v) => save(null, v)} onCancel={() => setEditing(null)} />}
          {messages === null && !error && <p className="text-sm text-muted-foreground">טוען...</p>}
          {messages !== null && current.length === 0 && editing !== "new" && <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">עוד אין הודעות.</p>}
          <ul className="space-y-2">{current.map(row)}</ul>
          {ended.length > 0 && (
            <div className="pt-2">
              <Button variant="ghost" size="sm" onClick={() => setShowEnded((s) => !s)}>{showEnded ? "הסתר" : "הצג"} הודעות שהסתיימו ({ended.length})</Button>
              {showEnded && <ul className="mt-2 space-y-2 opacity-80">{ended.map(row)}</ul>}
            </div>
          )}
        </section>

        <section>
          <h2 className="mb-2 text-sm font-semibold">מה יופיע בכל יום</h2>
          <ul className="divide-y divide-border rounded-lg border border-border bg-card text-sm">
            {days.map((d) => (
              <li key={d.date} className="flex gap-2 px-3 py-2">
                <span className="w-20 shrink-0 tabular-nums text-muted-foreground">{DAY_LETTERS[d.dow]}, {short(d.date)}</span>
                <span className="min-w-0 flex-1">
                  {d.messages.length === 0 && <span className="text-muted-foreground/60">אין הודעות</span>}
                  {d.messages.map((m) => (
                    <span key={m.id} className="flex items-center gap-1">
                      <span className="truncate">{m.title}</span>
                      {m.lessons.join() !== "morning" && <span className="shrink-0 text-xs text-muted-foreground">({lessonsText(m.lessons)})</span>}
                      {m.hasSlide && <ImageIcon className="h-3 w-3 shrink-0 text-muted-foreground" aria-label="עם שקופית" />}
                    </span>
                  ))}
                </span>
                {d.lineup === "missing" && d.messages.some((m) => m.lessons.includes("morning")) && <AlertTriangle className="h-4 w-4 shrink-0 text-orange-600" aria-label={`אין "${CLOSING_ITEM}" ביום הזה`} />}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  );
}
