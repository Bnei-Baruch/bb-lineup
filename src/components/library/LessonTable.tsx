"use client";

import { useKmTags, parseTagIds } from "./TagPicker";
import { useState, useMemo, useEffect, Fragment } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { StatusBadge, STATUS_CONFIG } from "./StatusBadge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/lib/button-variants";
import { formatDate } from "@/lib/dates";
import { formatDurationSec } from "@/lib/time";
import { Pencil, Trash2, Copy, Filter, X, Video, BookOpen, FileText, ChevronDown, ChevronLeft } from "lucide-react";
import { timecodeToSeconds } from "@/lib/timecodes";

interface LessonPartRow {
  id: string;
  partNumber: number;
  startTimecode: string | null;
  endTimecode: string | null;
  broadcastDate: string | null;
  notes: string | null;
}

interface LessonRow {
  id: string;
  approvalStatus: string;
  recordingDate: string | null;
  broadcastDate: string | null;
  sourceRef: string | null;
  narratorName: string | null;
  videoDurationSec: number | null;
  articleReadingSec: number | null;
  startTimecode: string | null;
  endTimecode: string | null;
  tags: string | null;
  kmTagIds?: string | null;
  kmPageLink: string | null;
  articleSourceLink: string | null;
  transcriptionLink: string | null;
  transcriptionLinkEn: string | null;
  transcriptionLinkRu: string | null;
  transcriptionLinkEs: string | null;
  series: { id: string; name: string; color: string | null } | null;
  articleSource: { bookSeries: string | null; bookVolume: number | null; bookPage: number | null } | null;
  parts?: LessonPartRow[];
}

/** Cut duration of one timecode range, or 0 if not set/invalid. */
function cutSecOf(start: string | null, end: string | null): number {
  if (!start || !end) return 0;
  const cut = timecodeToSeconds(end) - timecodeToSeconds(start);
  return cut > 0 ? cut : 0;
}

/** Video length actually aired - sum of part cuts if the lesson has parts, otherwise the
 *  whole-lesson cut range if one's set, otherwise the full recording. */
function effectiveVideoSec(l: LessonRow): number {
  if (l.parts && l.parts.length > 0) {
    return l.parts.reduce((sum, p) => sum + cutSecOf(p.startTimecode, p.endTimecode), 0);
  }
  if (l.startTimecode && l.endTimecode) {
    const cut = timecodeToSeconds(l.endTimecode) - timecodeToSeconds(l.startTimecode);
    if (cut > 0) return cut;
  }
  return l.videoDurationSec ?? 0;
}

const INLINE_STATUS_OPTIONS = ["pending", "approved", "used"];

function StatusSelect({ status, onChange }: { status: string; onChange: (v: string) => void }) {
  const cfg = STATUS_CONFIG[status];
  return (
    <select
      value={status}
      onChange={(e) => onChange(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      className={`text-xs rounded-full border px-2 py-1 bg-background cursor-pointer ${cfg?.className ?? ""}`}
    >
      {INLINE_STATUS_OPTIONS.map((s) => (
        <option key={s} value={s}>{STATUS_CONFIG[s].label}</option>
      ))}
    </select>
  );
}

/** "YYYY-MM-DDT..." (or any Date-parsable string) -> "YYYY-MM-DD" for a native date input. */
function toDateInputValue(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 10);
}

function BroadcastDateInput({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  return (
    <input
      type="date"
      dir="ltr"
      defaultValue={toDateInputValue(value)}
      onClick={(e) => e.stopPropagation()}
      onBlur={(e) => {
        const next = e.target.value || null;
        if (next !== (toDateInputValue(value) || null)) onChange(next);
      }}
      className="text-xs border border-input rounded px-1.5 py-1 bg-background tabular-nums"
    />
  );
}

interface LessonTableProps {
  lessons: LessonRow[];
  seriesList: { id: string; name: string }[];
  currentSlotIds: string[];
  pastSlotIds: string[];
  onDelete: (id: string) => void;
  onDuplicate: (id: string) => void;
  onBulkDelete: (ids: string[]) => void;
  onBulkStatusChange: (ids: string[], status: string) => void;
  onBulkAssignSeries: (ids: string[], seriesId: string | null) => void;
  onInlineUpdate: (id: string, patch: { approvalStatus?: string; broadcastDate?: string | null }) => void;
}

export function LessonTable({ lessons, seriesList, currentSlotIds, pastSlotIds, onDelete, onDuplicate, onBulkDelete, onBulkStatusChange, onBulkAssignSeries, onInlineUpdate }: LessonTableProps) {
  const currentSet = useMemo(() => new Set(currentSlotIds), [currentSlotIds]);
  const pastSet = useMemo(() => new Set(pastSlotIds), [pastSlotIds]);

  // Filters
  // Filters live in the URL (?q=&series=&status=&used=&tag=&from=&to=&min=&max=) so a filtered view can be shared as a link.
  const params = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [filterSeries, setFilterSeries] = useState(params.get("series") ?? "");
  const [filterStatus, setFilterStatus] = useState(params.get("status") ?? "");
  const [filterUsed, setFilterUsed] = useState(params.get("used") ?? "");
  const [dateFrom, setDateFrom] = useState(params.get("from") ?? "");
  const [dateTo, setDateTo] = useState(params.get("to") ?? "");
  const [durMin, setDurMin] = useState(params.get("min") ?? "");
  const [durMax, setDurMax] = useState(params.get("max") ?? "");
  const [filterTag, setFilterTag] = useState(params.get("tag") ?? "");
  const [showFilters, setShowFilters] = useState(["series", "status", "used", "tag", "from", "to", "min", "max"].some((k) => params.get(k)));
  const { tags: kmCatalogue } = useKmTags();
  useEffect(() => {
    const url = new URL(window.location.href);
    const set = (k: string, v: string) => (v ? url.searchParams.set(k, v) : url.searchParams.delete(k));
    set("q", q); set("series", filterSeries); set("status", filterStatus); set("used", filterUsed); set("tag", filterTag);
    set("from", dateFrom); set("to", dateTo); set("min", durMin); set("max", durMax);
    window.history.replaceState(window.history.state, "", url.toString());
  }, [q, filterSeries, filterStatus, filterUsed, filterTag, dateFrom, dateTo, durMin, durMax]);
  // only tags that at least one lesson carries, with counts, so the filter never offers an empty result
  const tagOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const l of lessons) for (const id of parseTagIds(l.kmTagIds)) counts.set(id, (counts.get(id) ?? 0) + 1);
    return kmCatalogue.filter((t) => counts.has(t.id)).map((t) => ({ ...t, count: counts.get(t.id)! }));
  }, [lessons, kmCatalogue]);

  // Selection
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkStatus, setBulkStatus] = useState("approved");
  const [bulkSeriesId, setBulkSeriesId] = useState("");

  // Multi-part lessons are expanded by default; track exceptions the user collapsed instead.
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  function toggleExpanded(id: string) {
    setCollapsed((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  // Sorting
  type SortKey = "series" | "recordingDate" | "broadcastDate" | "duration" | "total" | "status";
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDesc, setSortDesc] = useState(true);

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDesc(!sortDesc);
    } else {
      setSortKey(key);
      setSortDesc(true);
    }
  }

  const activeFilterCount = [filterSeries, filterStatus, filterUsed, filterTag, dateFrom, dateTo, durMin, durMax]
    .filter(Boolean).length;

  const today = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const filtered = useMemo(() => {
    const result = lessons.filter((l) => {
      if (q && !l.sourceRef?.includes(q) &&
          !l.narratorName?.includes(q) && !l.tags?.includes(q) && !l.series?.name.includes(q)) return false;
      if (filterSeries && l.series?.id !== filterSeries) return false;
      if (filterStatus && l.approvalStatus !== filterStatus) return false;
      if (filterTag && !parseTagIds(l.kmTagIds).includes(filterTag)) return false;
      const bd = l.broadcastDate ? new Date(l.broadcastDate).toISOString().slice(0, 10) : null;
      if (filterUsed === "future" && (!bd || bd < today)) return false;
      if (filterUsed === "past" && (!bd || bd >= today)) return false;
      if (filterUsed === "unscheduled" && bd) return false;
      if (dateFrom && l.recordingDate && l.recordingDate < dateFrom) return false;
      if (dateTo && l.recordingDate && l.recordingDate > dateTo + "T23:59:59") return false;
      if (durMin && (l.videoDurationSec ?? 0) < parseInt(durMin) * 60) return false;
      if (durMax && (l.videoDurationSec ?? 0) > parseInt(durMax) * 60) return false;
      return true;
    });

    if (sortKey) {
      result.sort((a, b) => {
        let aVal: string | number = "";
        let bVal: string | number = "";
        if (sortKey === "series") {
          aVal = a.series?.name || "";
          bVal = b.series?.name || "";
        } else if (sortKey === "recordingDate") {
          aVal = a.recordingDate || "";
          bVal = b.recordingDate || "";
        } else if (sortKey === "broadcastDate") {
          aVal = a.broadcastDate || "";
          bVal = b.broadcastDate || "";
        } else if (sortKey === "duration") {
          aVal = (a.videoDurationSec ?? 0) + (a.articleReadingSec ?? 0);
          bVal = (b.videoDurationSec ?? 0) + (b.articleReadingSec ?? 0);
        } else if (sortKey === "total") {
          aVal = effectiveVideoSec(a) + (a.articleReadingSec ?? 0);
          bVal = effectiveVideoSec(b) + (b.articleReadingSec ?? 0);
        } else if (sortKey === "status") {
          const statusOrder = { pending: 0, approved: 1, used: 2 };
          aVal = statusOrder[a.approvalStatus as keyof typeof statusOrder] ?? 3;
          bVal = statusOrder[b.approvalStatus as keyof typeof statusOrder] ?? 3;
        }

        if (aVal < bVal) return sortDesc ? 1 : -1;
        if (aVal > bVal) return sortDesc ? -1 : 1;
        return 0;
      });
    }

    return result;
  }, [lessons, q, filterSeries, filterStatus, filterUsed, filterTag, dateFrom, dateTo, durMin, durMax, today, sortKey, sortDesc]);

  const allFilteredIds = filtered.map((l) => l.id);
  const allSelected = allFilteredIds.length > 0 && allFilteredIds.every((id) => selected.has(id));
  const someSelected = selected.size > 0;

  function toggleAll() {
    if (allSelected) {
      setSelected((prev) => { const next = new Set(prev); allFilteredIds.forEach((id) => next.delete(id)); return next; });
    } else {
      setSelected((prev) => new Set(Array.from(prev).concat(allFilteredIds)));
    }
  }

  function toggleOne(id: string) {
    setSelected((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  function clearFilters() {
    setFilterSeries(""); setFilterStatus(""); setFilterUsed(""); setFilterTag("");
    setDateFrom(""); setDateTo(""); setDurMin(""); setDurMax("");
  }

  return (
    <div className="space-y-3">
      {/* Search + filter toggle */}
      <div className="flex gap-2">
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="חיפוש לפי כותרת, מקור, קריין..."
          className="max-w-sm"
        />
        <Button
          variant={showFilters || activeFilterCount > 0 ? "default" : "outline"}
          size="sm"
          onClick={() => setShowFilters((v) => !v)}
          className="gap-1.5"
        >
          <Filter className="h-3.5 w-3.5" />
          סינון
          {activeFilterCount > 0 && (
            <span className="bg-primary-foreground text-primary rounded-full text-[10px] px-1.5">{activeFilterCount}</span>
          )}
        </Button>
        {activeFilterCount > 0 && (
          <Button variant="ghost" size="sm" onClick={clearFilters} className="gap-1">
            <X className="h-3.5 w-3.5" /> נקה
          </Button>
        )}
      </div>

      {/* Filter panel */}
      {showFilters && (
        <div className="border border-border rounded-lg p-4 grid grid-cols-2 md:grid-cols-4 gap-3 bg-muted/30">
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">סדרה</label>
            <select
              value={filterSeries}
              onChange={(e) => setFilterSeries(e.target.value)}
              className="w-full h-8 rounded-md border border-input bg-background px-2 text-sm"
            >
              <option value="">הכל</option>
              {seriesList.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">סטטוס</label>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="w-full h-8 rounded-md border border-input bg-background px-2 text-sm"
            >
              <option value="">הכל</option>
              <option value="pending">ממתין</option>
              <option value="approved">מאושר</option>
              <option value="used">שודר</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">תגית</label>
            <select
              value={filterTag}
              onChange={(e) => setFilterTag(e.target.value)}
              className="w-full h-8 rounded-md border border-input bg-background px-2 text-sm"
            >
              <option value="">הכל</option>
              {tagOptions.map((t) => <option key={t.id} value={t.id}>{t.label} ({t.count})</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">שימוש בתוכנית</label>
            <select
              value={filterUsed}
              onChange={(e) => setFilterUsed(e.target.value)}
              className="w-full h-8 rounded-md border border-input bg-background px-2 text-sm"
            >
              <option value="">הכל</option>
              <option value="future">תאריך שידור עתידי</option>
              <option value="past">שודר (תאריך שידור עבר)</option>
              <option value="unscheduled">ללא תאריך שידור</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">תאריך הקלטה מ–</label>
            <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="h-8 text-sm" dir="ltr" />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">תאריך הקלטה עד</label>
            <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="h-8 text-sm" dir="ltr" />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">משך מינימום (דקות)</label>
            <Input type="number" value={durMin} onChange={(e) => setDurMin(e.target.value)} className="h-8 text-sm" placeholder="0" dir="ltr" />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">משך מקסימום (דקות)</label>
            <Input type="number" value={durMax} onChange={(e) => setDurMax(e.target.value)} className="h-8 text-sm" placeholder="∞" dir="ltr" />
          </div>
        </div>
      )}

      {/* Bulk action bar */}
      {someSelected && (
        <div className="flex flex-wrap items-center gap-3 px-3 py-2 bg-primary/10 border border-primary/30 rounded-lg text-sm">
          <span className="font-medium">{selected.size} נבחרו</span>
          <div className="flex items-center gap-1.5">
            <select
              value={bulkStatus}
              onChange={(e) => setBulkStatus(e.target.value)}
              className="h-7 rounded border border-input bg-background px-2 text-xs"
            >
              <option value="pending">ממתין</option>
              <option value="approved">מאושר</option>
              <option value="used">שודר</option>
            </select>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={() => { onBulkStatusChange(Array.from(selected), bulkStatus); setSelected(new Set()); }}
            >
              שנה סטטוס
            </Button>
          </div>
          <div className="flex items-center gap-1.5">
            <select
              value={bulkSeriesId}
              onChange={(e) => setBulkSeriesId(e.target.value)}
              className="h-7 rounded border border-input bg-background px-2 text-xs"
            >
              <option value="">— בחר סדרה —</option>
              {seriesList.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              <option value="__none__">הסר מסדרה</option>
            </select>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              disabled={!bulkSeriesId}
              onClick={() => {
                onBulkAssignSeries(Array.from(selected), bulkSeriesId === "__none__" ? null : bulkSeriesId);
                setSelected(new Set());
                setBulkSeriesId("");
              }}
            >
              שייך לסדרה
            </Button>
          </div>
          <Button
            size="sm"
            variant="destructive"
            onClick={() => { onBulkDelete(Array.from(selected)); setSelected(new Set()); }}
          >
            <Trash2 className="me-1.5 h-3.5 w-3.5" />
            מחק נבחרים
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>ביטול</Button>
        </div>
      )}

      {/* Table */}
      <div className="border border-border rounded-lg overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-muted text-muted-foreground">
            <tr>
              <th className="px-3 py-2 w-8">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={toggleAll}
                  className="rounded"
                />
              </th>
              <th className="px-4 py-2 text-start font-medium">כותרת / מקור</th>
              <th className="px-4 py-2 text-start font-medium cursor-pointer hover:bg-muted-foreground/10 select-none" onClick={() => toggleSort("series")}>
                סדרה {sortKey === "series" && (sortDesc ? "↓" : "↑")}
              </th>
              <th className="px-4 py-2 text-start font-medium">קישורים</th>
              <th className="px-4 py-2 text-start font-medium cursor-pointer hover:bg-muted-foreground/10 select-none" onClick={() => toggleSort("recordingDate")}>
                הקלטה {sortKey === "recordingDate" && (sortDesc ? "↓" : "↑")}
              </th>
              <th className="px-4 py-2 text-start font-medium cursor-pointer hover:bg-muted-foreground/10 select-none" onClick={() => toggleSort("broadcastDate")}>
                שידור {sortKey === "broadcastDate" && (sortDesc ? "↓" : "↑")}
              </th>
              <th className="px-4 py-2 text-start font-medium cursor-pointer hover:bg-muted-foreground/10 select-none" onClick={() => toggleSort("duration")}>
                משך {sortKey === "duration" && (sortDesc ? "↓" : "↑")}
              </th>
              <th className="px-4 py-2 text-start font-medium cursor-pointer hover:bg-muted-foreground/10 select-none" onClick={() => toggleSort("total")}>
                סה״כ {sortKey === "total" && (sortDesc ? "↓" : "↑")}
              </th>
              <th className="px-4 py-2 text-start font-medium cursor-pointer hover:bg-muted-foreground/10 select-none" onClick={() => toggleSort("status")}>
                סטטוס {sortKey === "status" && (sortDesc ? "↓" : "↑")}
              </th>
              <th className="px-4 py-2 w-8"></th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 && (
              <tr>
                <td colSpan={10} className="px-4 py-8 text-center text-muted-foreground">אין שיעורים</td>
              </tr>
            )}
            {filtered.map((l) => (
              <Fragment key={l.id}>
              <tr
                className={`border-t border-border transition-colors ${selected.has(l.id) ? "bg-primary/5" : "hover:bg-accent/30"}`}
              >
                <td className="px-3 py-3">
                  <input
                    type="checkbox"
                    checked={selected.has(l.id)}
                    onChange={() => toggleOne(l.id)}
                    className="rounded"
                  />
                </td>
                <td className="px-4 py-3 max-w-md">
                  <div className="flex items-center gap-1.5">
                    {l.parts && l.parts.length > 0 && (
                      <button
                        type="button"
                        onClick={() => toggleExpanded(l.id)}
                        className="text-muted-foreground hover:text-foreground shrink-0"
                        title={collapsed.has(l.id) ? "הצג חלקים" : "כווץ חלקים"}
                      >
                        {collapsed.has(l.id) ? <ChevronLeft className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      </button>
                    )}
                    <Link href={`/library/${l.id}`} className="hover:underline">
                      {l.sourceRef ?? "—"}
                    </Link>
                    {l.parts && l.parts.length > 0 && (
                      <span className="text-[10px] shrink-0 px-1.5 py-0.5 rounded-full border border-border text-muted-foreground">
                        {l.parts.length} חלקים
                      </span>
                    )}
                  </div>
                </td>
                <td className="px-4 py-3">
                  {l.series ? (
                    <span
                      className="inline-flex items-center gap-1 text-xs px-1.5 py-0.5 rounded-full border"
                      style={l.series.color ? { borderColor: l.series.color, color: l.series.color } : undefined}
                    >
                      {l.series.name}
                    </span>
                  ) : "—"}
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-1.5">
                    {l.kmPageLink && (
                      <a href={l.kmPageLink} target="_blank" rel="noopener noreferrer" className="text-muted-foreground hover:text-foreground" title="וידאו בקבלה מדיה">
                        <Video className="h-4 w-4" />
                      </a>
                    )}
                    {l.articleSourceLink && (
                      <a href={l.articleSourceLink} target="_blank" rel="noopener noreferrer" className="text-muted-foreground hover:text-foreground" title="מקור">
                        <BookOpen className="h-4 w-4" />
                      </a>
                    )}
                    {l.articleSource?.bookPage && (() => {
                      const { bookSeries, bookVolume, bookPage } = l.articleSource!;
                      const HEB_VOLS = ["", "א׳", "ב׳", "ג׳"];
                      let volLabel = "";
                      let title = "";
                      if (bookSeries === "rabash") {
                        volLabel = HEB_VOLS[bookVolume ?? 0] ?? "";
                        title = `עמוד בכתבי רב״ש${volLabel ? " כרך " + volLabel : ""}`;
                      } else if (bookSeries === "zohar-laam") {
                        volLabel = bookVolume ? `כרך ${bookVolume}` : "";
                        title = `עמוד בזוהר לעם${volLabel ? " " + volLabel : ""}`;
                      } else if (bookSeries === "tes") {
                        volLabel = bookVolume ? `כרך ${bookVolume}` : "";
                        title = `עמוד בתלמוד עשר הספירות${volLabel ? " " + volLabel : ""}`;
                      } else {
                        volLabel = bookVolume ? `${bookVolume}` : "";
                        title = "עמוד";
                      }
                      return (
                        <span className="text-[10px] font-mono text-muted-foreground border border-border rounded px-1" title={title}>
                          {volLabel ? volLabel + " " : ""}{bookPage}
                        </span>
                      );
                    })()}
                    {l.transcriptionLink && (
                      <a href={l.transcriptionLink} target="_blank" rel="noopener noreferrer" className="text-muted-foreground hover:text-foreground" title="תמלול (עברית)">
                        <FileText className="h-4 w-4" />
                      </a>
                    )}
                    {([
                      ["EN", l.transcriptionLinkEn, "תמלול (אנגלית)"],
                      ["RU", l.transcriptionLinkRu, "תמלול (רוסית)"],
                      ["ES", l.transcriptionLinkEs, "תמלול (ספרדית)"],
                    ] as const).map(([code, link, title]) =>
                      link ? (
                        <a
                          key={code}
                          href={link}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={title}
                          className="text-[10px] font-mono text-muted-foreground hover:text-foreground border border-border rounded px-1"
                        >
                          {code}
                        </a>
                      ) : null
                    )}
                    {!l.kmPageLink && !l.articleSourceLink && !l.transcriptionLink && !l.transcriptionLinkEn && !l.transcriptionLinkRu && !l.transcriptionLinkEs && (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </div>
                </td>
                <td className="px-4 py-3 tabular-nums">{l.recordingDate ? formatDate(l.recordingDate) : "—"}</td>
                <td className="px-4 py-3 tabular-nums">
                  {l.parts && l.parts.length > 0 ? (
                    <span className="text-muted-foreground">—</span>
                  ) : (
                    <BroadcastDateInput
                      value={l.broadcastDate}
                      onChange={(v) => onInlineUpdate(l.id, { broadcastDate: v })}
                    />
                  )}
                </td>
                <td className="px-4 py-3 tabular-nums">
                  <div className="flex flex-col gap-0.5">
                    {l.videoDurationSec ? (() => {
                      const hasCut = l.startTimecode && l.endTimecode;
                      const cutSec = hasCut
                        ? timecodeToSeconds(l.endTimecode!) - timecodeToSeconds(l.startTimecode!)
                        : null;
                      return (
                        <span className="flex items-center gap-1 text-xs">
                          <Video className="h-3 w-3 text-muted-foreground" />
                          {cutSec != null && cutSec > 0
                            ? <>{formatDurationSec(cutSec)} <span className="text-muted-foreground">({formatDurationSec(l.videoDurationSec)})</span></>
                            : formatDurationSec(l.videoDurationSec)
                          }
                        </span>
                      );
                    })() : (
                      <span className="inline-flex w-fit items-center gap-1 rounded border border-red-300 bg-red-50 px-1.5 py-0.5 text-[11px] font-medium text-red-700" title="לשיעור אין קובץ וידאו/אודיו עם משך ב-KabbalaMedia, ולכן הוא לא ישובץ אוטומטית">
                        <Video className="h-3 w-3" />אין וידאו
                      </span>
                    )}
                    {l.articleReadingSec ? (
                      <span className="flex items-center gap-1 text-xs"><BookOpen className="h-3 w-3 text-muted-foreground" />{formatDurationSec(l.articleReadingSec)}</span>
                    ) : null}
                    
                  </div>
                </td>
                <td className="px-4 py-3 tabular-nums">
                  {l.videoDurationSec || l.articleReadingSec
                    ? formatDurationSec(effectiveVideoSec(l) + (l.articleReadingSec ?? 0))
                    : "—"}
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-1">
                    <StatusSelect
                      status={l.approvalStatus}
                      onChange={(v) => onInlineUpdate(l.id, { approvalStatus: v })}
                    />
                    {currentSet.has(l.id) && <StatusBadge status="scheduled" />}
                    {pastSet.has(l.id) && l.approvalStatus !== "used" && !currentSet.has(l.id) && (
                      <StatusBadge status="broadcast" />
                    )}
                  </div>
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-1">
                    <Link href={`/library/${l.id}`} className={buttonVariants({ variant: "ghost", size: "icon" })}>
                      <Pencil className="h-4 w-4" />
                    </Link>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => onDuplicate(l.id)}
                      title="שכפל שיעור"
                    >
                      <Copy className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => onDelete(l.id)}
                      className="text-destructive hover:text-destructive"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </td>
              </tr>
              {!collapsed.has(l.id) && l.parts && l.parts.map((p) => {
                const cut = cutSecOf(p.startTimecode, p.endTimecode);
                return (
                  <tr key={p.id} className="border-t border-border bg-muted/20 text-muted-foreground">
                    <td></td>
                    <td className="px-4 py-1.5">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-medium text-foreground shrink-0">↳ חלק {p.partNumber}</span>
                        {(p.startTimecode || p.endTimecode) && (
                          <span className="text-xs font-mono text-muted-foreground shrink-0" dir="ltr">{p.startTimecode ?? "—"}–{p.endTimecode ?? "—"}</span>
                        )}
                        {p.notes && <span className="text-xs truncate">{p.notes}</span>}
                      </div>
                    </td>
                    <td className="px-4 py-1.5">—</td>
                    <td className="px-4 py-1.5">—</td>
                    <td className="px-4 py-1.5">—</td>
                    <td className="px-4 py-1.5 tabular-nums text-xs">{p.broadcastDate ? formatDate(p.broadcastDate) : "—"}</td>
                    <td className="px-4 py-1.5 tabular-nums text-xs">
                      {cut > 0 ? (
                        <span className="flex items-center gap-1"><Video className="h-3 w-3" />{formatDurationSec(cut)}</span>
                      ) : "—"}
                    </td>
                    <td className="px-4 py-1.5 tabular-nums text-xs">{cut > 0 ? formatDurationSec(cut) : "—"}</td>
                    <td className="px-4 py-1.5">—</td>
                    <td className="px-4 py-1.5"></td>
                  </tr>
                );
              })}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      {/* Totals */}
      {(() => {
        let videoSec = 0;
        let articleSec = 0;
        for (const l of filtered) {
          if (l.videoDurationSec) {
            const hasCut = l.startTimecode && l.endTimecode;
            const cut = hasCut
              ? timecodeToSeconds(l.endTimecode!) - timecodeToSeconds(l.startTimecode!)
              : null;
            videoSec += (cut && cut > 0) ? cut : l.videoDurationSec;
          }
          if (l.articleReadingSec) articleSec += l.articleReadingSec;
        }
        const roundMin = (sec: number) => Math.round(sec / 60);
        const fmtMin = (sec: number) => {
          const m = roundMin(sec);
          const h = Math.floor(m / 60);
          const rem = m % 60;
          return h > 0 ? `${h}:${String(rem).padStart(2, "0")} שעות` : `${rem} דקות`;
        };
        const totalSec = videoSec + articleSec;
        if (totalSec === 0) return <p className="text-xs text-muted-foreground">{filtered.length} שיעורים</p>;
        return (
          <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
            <span>{filtered.length} שיעורים</span>
            {videoSec > 0 && (
              <span className="flex items-center gap-1">
                <Video className="h-3 w-3" />
                <span className="font-medium text-foreground">{fmtMin(videoSec)}</span>
              </span>
            )}
            {articleSec > 0 && (
              <span className="flex items-center gap-1">
                <BookOpen className="h-3 w-3" />
                <span className="font-medium text-foreground">{fmtMin(articleSec)}</span>
              </span>
            )}
            {videoSec > 0 && articleSec > 0 && (
              <span className="font-semibold text-foreground">סה״כ {fmtMin(totalSec)}</span>
            )}
          </div>
        );
      })()}
    </div>
  );
}
