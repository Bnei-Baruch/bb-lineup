"use client";

import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { Input } from "@/components/ui/input";

export interface KmTagOption { id: string; label: string; path: string }

let catalogue: Promise<KmTagOption[]> | null = null;

/** The KabbalaMedia tag catalogue (loaded once per page). */
export function useKmTags(): { tags: KmTagOption[]; error: boolean } {
  const [tags, setTags] = useState<KmTagOption[]>([]);
  const [error, setError] = useState(false);
  useEffect(() => {
    catalogue ??= fetch("/api/km/tags").then((r) => (r.ok ? r.json() : Promise.reject())).then((b) => b.tags as KmTagOption[]);
    catalogue.then(setTags).catch(() => { catalogue = null; setError(true); });
  }, []);
  return { tags, error };
}

export function parseTagIds(raw: string | string[] | null | undefined): string[] {
  if (Array.isArray(raw)) return raw;
  if (!raw) return [];
  try { const v = JSON.parse(raw); return Array.isArray(v) ? v : []; } catch { return []; }
}

/** Pick tags from the KabbalaMedia catalogue only (no free text). */
export function TagPicker({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const { tags, error } = useKmTags();
  const [q, setQ] = useState("");
  const byId = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);
  const matches = useMemo(() => {
    const s = q.trim();
    if (!s) return [];
    return tags.filter((t) => !value.includes(t.id) && (t.label.includes(s) || t.path.includes(s))).slice(0, 12);
  }, [q, tags, value]);

  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.map((id) => (
            <span key={id} className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs">
              {byId.get(id)?.label ?? id}
              <button type="button" aria-label="הסר תגית" onClick={() => onChange(value.filter((x) => x !== id))}><X className="h-3 w-3" /></button>
            </span>
          ))}
        </div>
      )}
      <div className="relative">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={error ? "טעינת התגיות מ-KabbalaMedia נכשלה" : "חיפוש תגית מ-KabbalaMedia…"} disabled={error} />
        {matches.length > 0 && (
          <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-md border border-border bg-background shadow-md">
            {matches.map((t) => (
              <li key={t.id}>
                <button type="button" className="w-full px-3 py-1.5 text-start text-sm hover:bg-accent" onClick={() => { onChange([...value, t.id]); setQ(""); }}>
                  {t.label}{t.path && <span className="ms-2 text-xs text-muted-foreground">{t.path}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
