"use client";

import { useState } from "react";
import { ImagePlus, X } from "lucide-react";
import { authHeaders } from "@/lib/keycloak-token";
import { DAY_NAMES } from "@/lib/dates";
import { DATE_TOKEN, DAY_TOKEN, LESSONS, LESSON_NAMES, fillDate, parseMessageInput, slideUrl, type MessageInput } from "@/lib/message-rules";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const SHRINK_ABOVE = 900 * 1024;
const MAX_WIDTH = 1920;

/** Large pictures are redrawn at broadcast width, so the upload stays under a web server's usual 1MB limit. */
async function shrink(file: File): Promise<Blob> {
  if (file.size <= SHRINK_ABOVE) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_WIDTH / bitmap.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.fillStyle = "#000"; // JPEG has no transparency
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.92, 0.85, 0.75]) {
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", quality));
      if (blob && blob.size <= SHRINK_ABOVE) return blob;
    }
  } catch { /* not a picture the browser can open: the server answers what is wrong */ }
  return file;
}

export function MessageForm({ initial, sampleDate, onSave, onCancel }: {
  initial: MessageInput;
  /** a date to show how {יום} and {תאריך} will read */
  sampleDate: string;
  /** returns an error to show, or null when saved */
  onSave: (value: MessageInput) => Promise<string | null>;
  onCancel: () => void;
}) {
  const [form, setForm] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "upload" | null>(null);
  const [skip, setSkip] = useState("");
  const set = <K extends keyof MessageInput>(k: K, v: MessageInput[K]) => { setForm((f) => ({ ...f, [k]: v })); setError(null); };

  function insert(token: string) {
    const el = document.getElementById("msg-text") as HTMLTextAreaElement | null;
    const at = el?.selectionStart ?? form.text.length;
    set("text", form.text.slice(0, at) + token + form.text.slice(el?.selectionEnd ?? at));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + token.length, at + token.length); });
  }

  async function upload(file: File) {
    setBusy("upload");
    setError(null);
    try {
      const body = new FormData();
      body.append("file", await shrink(file), "slide");
      const res = await fetch("/api/messages/slide", { method: "POST", headers: await authHeaders(), body });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.file) setError(data?.error ?? (res.status === 413 ? "התמונה גדולה מדי" : "העלאת התמונה נכשלה"));
      else set("slideFile", data.file);
    } catch {
      setError("העלאת התמונה נכשלה, כדאי לנסות שוב");
    } finally {
      setBusy(null);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = parseMessageInput(form);
    if (!parsed.ok) { setError(parsed.error); return; }
    setBusy("save");
    const problem = await onSave(parsed.value);
    setBusy(null);
    if (problem) setError(problem);
  }

  const hasToken = form.text.includes(DAY_TOKEN) || form.text.includes(DATE_TOKEN);
  return (
    <form onSubmit={submit} className="space-y-4 rounded-lg border border-border bg-card p-4">
      <div className="space-y-1">
        <Label htmlFor="msg-title">שם קצר</Label>
        <Input id="msg-title" value={form.title} onChange={(e) => set("title", e.target.value)} placeholder="ישיבת חברים" />
      </div>

      <div className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label htmlFor="msg-text">טקסט לקריין</Label>
          <span className="flex gap-1">
            <Button type="button" variant="outline" size="xs" onClick={() => insert(DAY_TOKEN)}>הוסף יום</Button>
            <Button type="button" variant="outline" size="xs" onClick={() => insert(DATE_TOKEN)}>הוסף תאריך</Button>
          </span>
        </div>
        <Textarea id="msg-text" rows={6} value={form.text} onChange={(e) => set("text", e.target.value)}
          placeholder={`היום, ${DAY_TOKEN}, ${DATE_TOKEN}, תתקיים...`} />
        {hasToken && (
          <p className="whitespace-pre-wrap rounded bg-muted px-2 py-1 text-xs text-muted-foreground">כך זה ייראה: {fillDate(form.text, sampleDate)}</p>
        )}
      </div>

      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">באילו שיעורים</legend>
        <div className="flex flex-wrap gap-1.5">
          {LESSONS.map((l) => {
            const on = form.lessons.includes(l);
            return (
              <button key={l} type="button" aria-pressed={on}
                onClick={() => set("lessons", on ? form.lessons.filter((x) => x !== l) : LESSONS.filter((x) => x === l || form.lessons.includes(x)))}
                className={`rounded-md border px-3 py-1.5 text-sm ${on ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent"}`}>
                {LESSON_NAMES[l]}
              </button>
            );
          })}
          <Button type="button" variant="ghost" size="sm" onClick={() => set("lessons", form.lessons.length === LESSONS.length ? [] : [...LESSONS])}>
            {form.lessons.length === LESSONS.length ? "נקה" : "כל השיעורים"}
          </Button>
        </div>
      </fieldset>

      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">ימים בשבוע</legend>
        <div className="flex flex-wrap gap-1.5">
          {DAY_NAMES.map((name, d) => {
            const on = form.daysOfWeek.includes(d);
            return (
              <button key={d} type="button" aria-pressed={on}
                onClick={() => set("daysOfWeek", on ? form.daysOfWeek.filter((x) => x !== d) : [...form.daysOfWeek, d].sort())}
                className={`rounded-md border px-3 py-1.5 text-sm ${on ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent"}`}>
                {name}
              </button>
            );
          })}
          <Button type="button" variant="ghost" size="sm" onClick={() => set("daysOfWeek", form.daysOfWeek.length === 7 ? [] : [0, 1, 2, 3, 4, 5, 6])}>
            {form.daysOfWeek.length === 7 ? "נקה" : "כל הימים"}
          </Button>
        </div>
      </fieldset>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <Label htmlFor="msg-from">מתאריך</Label>
          <Input id="msg-from" type="date" value={form.startDate} onChange={(e) => {
            const v = e.target.value;
            setError(null);
            setForm((f) => ({ ...f, startDate: v, endDate: f.endDate && f.endDate >= v ? f.endDate : v }));
          }} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="msg-to">עד תאריך</Label>
          <Input id="msg-to" type="date" min={form.startDate} value={form.endDate} onChange={(e) => set("endDate", e.target.value)} />
        </div>
      </div>

      <div className="space-y-1">
        <Label htmlFor="msg-skip">לא להציג בתאריכים (לא חובה)</Label>
        <div className="flex flex-wrap items-center gap-1.5">
          <Input id="msg-skip" type="date" className="w-40" min={form.startDate} max={form.endDate} value={skip} onChange={(e) => setSkip(e.target.value)} />
          <Button type="button" variant="outline" disabled={!skip} onClick={() => { set("skipDates", Array.from(new Set([...form.skipDates, skip])).sort()); setSkip(""); }}>הוסף</Button>
          {form.skipDates.map((d) => (
            <span key={d} className="inline-flex items-center gap-1 rounded bg-muted px-2 py-1 text-xs tabular-nums">
              {d.split("-").reverse().join(".")}
              <button type="button" onClick={() => set("skipDates", form.skipDates.filter((x) => x !== d))} aria-label="הסר"><X className="h-3 w-3" /></button>
            </span>
          ))}
        </div>
      </div>

      <div className="space-y-1">
        <span className="text-sm font-medium">שקופית (לא חובה)</span>
        {form.slideFile ? (
          <div className="flex items-start gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={slideUrl(form.slideFile)} alt="השקופית שצורפה" className="max-h-40 rounded border border-border" />
            <Button type="button" variant="outline" size="sm" onClick={() => set("slideFile", null)}>הסר</Button>
          </div>
        ) : (
          <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-input p-4 text-sm text-muted-foreground hover:bg-accent"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f && !busy) upload(f); }}>
            <ImagePlus className="h-4 w-4" />
            {busy === "upload" ? "מעלה..." : "העלאת תמונה, או גרירה לכאן"}
            <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={!!busy}
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) upload(f); }} />
          </label>
        )}
      </div>

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={!!busy}>{busy === "save" ? "שומר..." : "שמירה"}</Button>
        <Button type="button" variant="outline" onClick={onCancel}>ביטול</Button>
      </div>
    </form>
  );
}
