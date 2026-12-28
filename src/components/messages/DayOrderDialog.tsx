"use client";

import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { authHeaders } from "@/lib/keycloak-token";
import { formatDate } from "@/lib/dates";
import type { DayOrder, Lesson } from "@/types/messages";
import { LESSON_NAMES } from "@/lib/message-rules";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

/** Order and hide the closing messages of one lesson on one day. */
export function DayOrderDialog({ date, lesson, onClose, onSaved }: { date: string; lesson: Lesson; onClose: () => void; onSaved: () => void }) {
  const [day, setDay] = useState<DayOrder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function call(init: RequestInit, url = "/api/messages/day/order"): Promise<DayOrder | null> {
    try {
      const res = await fetch(url, { ...init, cache: "no-store", headers: { ...(await authHeaders()), "Content-Type": "application/json" } });
      const data = await res.json().catch(() => null);
      if (res.ok) return data as DayOrder;
      setError(data?.error ?? "הפעולה נכשלה");
    } catch {
      setError("אין חיבור לשרת, כדאי לנסות שוב");
    }
    return null;
  }

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { call({}, `/api/messages/day/order?date=${date}&lesson=${lesson}`).then(setDay); }, [date, lesson]);

  function move(i: number, by: -1 | 1) {
    if (!day) return;
    const items = [...day.items];
    [items[i], items[i + by]] = [items[i + by], items[i]];
    setDay({ ...day, items });
  }

  async function save(general: boolean) {
    if (!day) return;
    setBusy(true);
    setError(null);
    const saved = await call({
      method: "PUT",
      body: JSON.stringify({
        date,
        lesson,
        ids: general ? null : day.items.map((m) => m.id),
        hidden: day.items.filter((m) => m.hidden).map((m) => m.id),
      }),
    });
    setBusy(false);
    if (saved) { onSaved(); onClose(); }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent dir="rtl" showCloseButton={false} onClick={(e) => e.stopPropagation()}>
        <DialogTitle>{`סדר ההודעות · שיעור ${LESSON_NAMES[lesson]} · ${formatDate(new Date(date + "T00:00:00.000Z"))}`}</DialogTitle>
        {!day && !error && <p className="text-muted-foreground">טוען...</p>}
        {day && day.items.length === 0 && <p className="text-muted-foreground">אין הודעות לשיעור הזה</p>}
        <ul className="space-y-1">
          {day?.items.map((m, i) => (
            <li key={m.id} className="flex items-center gap-2 rounded-md border border-border px-2 py-1">
              <span className={`min-w-0 flex-1 ${m.hidden ? "text-muted-foreground line-through" : ""}`}>{m.title}</span>
              <label className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                <input type="checkbox" checked={m.hidden}
                  onChange={(e) => setDay({ ...day, items: day.items.map((x) => (x.id === m.id ? { ...x, hidden: e.target.checked } : x)) })} />
                לא להציג היום
              </label>
              <Button type="button" variant="ghost" size="icon-sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label="הזז למעלה"><ArrowUp /></Button>
              <Button type="button" variant="ghost" size="icon-sm" disabled={i === day.items.length - 1} onClick={() => move(i, 1)} aria-label="הזז למטה"><ArrowDown /></Button>
            </li>
          ))}
        </ul>
        {error && <p role="alert" className="text-destructive">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={!day || busy} onClick={() => save(false)}>{busy ? "שומר..." : "שמירה"}</Button>
          <Button type="button" variant="outline" onClick={onClose}>ביטול</Button>
          {day?.custom && <Button type="button" variant="ghost" disabled={busy} onClick={() => save(true)}>חזרה לסדר הרגיל</Button>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
