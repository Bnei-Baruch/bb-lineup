"use client";

import { useState, useEffect } from "react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetFooter } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { LessonPicker } from "./LessonPicker";
import { SourceSearch } from "@/components/library/SourceSearch";
import { SlotWithLesson, SlotType, SLOT_TYPE_LABELS, TRANSITION_LABELS, TransitionType, LessonSummary, COMPONENT_CATEGORIES } from "@/types";
import { Loader2, Plus, X } from "lucide-react";
import { formatDurationSec, parseDurationToSec } from "@/lib/time";
import { itemLabel } from "./slot-table-shared";
import { LineupLinkPicker } from "./LineupLinkPicker";
import { songCode, songOldContent } from "@/lib/song";
import { CustomLink, parseCustomLinks, stringifyCustomLinks } from "@/lib/custom-links";

interface SlotEditorProps {
  slot: Partial<SlotWithLesson> & { dayId: string; slotType: SlotType };
  allSlots?: SlotWithLesson[];
  open: boolean;
  onClose: () => void;
  onSave: (data: Partial<SlotWithLesson>) => Promise<void>;
}

export function SlotEditor({ slot, allSlots = [], open, onClose, onSave }: SlotEditorProps) {
  const [form, setForm] = useState(initForm(slot));
  const [lesson, setLesson] = useState<LessonSummary | null>(slot.lesson ?? null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [wordCount, setWordCount] = useState("");
  const [saveAsComponent, setSaveAsComponent] = useState(false);
  const [componentName, setComponentName] = useState("");
  const [componentCategory, setComponentCategory] = useState("custom");
  const [savingComponent, setSavingComponent] = useState(false);
  const [componentSaved, setComponentSaved] = useState<string | null>(null);
  const [fetchingLikutim, setFetchingLikutim] = useState(false);
  const [genIntro, setGenIntro] = useState(false);
  const [introError, setIntroError] = useState<string | null>(null);

  async function generateIntro() {
    if (!slot.id) return;
    setGenIntro(true); setIntroError(null);
    try {
      const r = await fetch(`/api/slots/${slot.id}/article-intro`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ script: form.narratorScript }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "שגיאה");
      set("narratorScript", d.text);
    } catch (e) {
      setIntroError(e instanceof Error ? e.message : "שגיאה");
    } finally {
      setGenIntro(false);
    }
  }
  const [templateOptions, setTemplateOptions] = useState<{ id: string; label: string }[]>([]);

  useEffect(() => {
    if (open) {
      setForm(initForm(slot));
      setLesson(slot.lesson ?? null);
    }
  }, [open, slot]);

  useEffect(() => {
    fetch("/api/kli/templates")
      .then((r) => (r.ok ? r.json() : { templates: [] }))
      .then((data: { templates: { id: string; translations: Record<string, string> }[] }) => {
        setTemplateOptions((data.templates ?? []).map((t) => ({ id: t.id, label: t.translations.he ?? t.id })));
      })
      .catch(() => {});
  }, []);

  function initForm(s: Partial<SlotWithLesson>) {
    const isSong = s.slotType === "song"; // a song has only its code, no content text
    return {
      label: s.label ?? "",
      durationMin: s.durationSec ? formatDurationSec(s.durationSec) : "",
      notes: s.notes ?? "",
      narratorScript: isSong ? "" : (s.narratorScript ?? ""),
      transitionType: s.transitionType ?? "",
      studyMaterialLink: s.studyMaterialLink ?? "",
      studyMaterialSourceRef: s.studyMaterialSourceRef ?? "",
      studyMaterialSourceId: s.studyMaterialSourceId ?? "",
      lineupLink: s.lineupLink ?? "",
      slidesLink: s.slidesLink ?? "",
      mediaCode: isSong ? songCode(s) : (s.mediaCode ?? ""),
      recordedLessonLink: s.recordedLessonLink ?? "",
      startTimecode: s.startTimecode ?? "",
      endTimecode: s.endTimecode ?? "",
      openingWords: s.openingWords ?? "",
      closingWords: s.closingWords ?? "",
      hasSubtitles: s.hasSubtitles ?? false,
      hasWorkshopQuestions: s.hasWorkshopQuestions ?? false,
      language: s.language ?? "",
      chevrutaPartners: s.chevrutaPartners ? JSON.parse(s.chevrutaPartners).join(", ") : "",
      groupLeader: s.groupLeader ?? "",
      likutimLink: s.likutimLink ?? "",
      likutimName: s.likutimName ?? "",
      customLinks: parseCustomLinks(s.customLinks),
      contactPerson: s.contactPerson ?? "",
      holidayTag: s.holidayTag ?? "",
      partNumber: String(s.partNumber ?? ""),
      lessonId: s.lessonId ?? null,
      lessonPartId: s.lessonPartId ?? null,
      transcriptionLink: s.lesson?.transcriptionLink ?? "",
      parentSlotId: s.parentSlotId ?? "",
      partType: s.partType ?? "",
    };
  }

  function set(field: string, value: string | boolean) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  function addCustomLink() {
    setForm((f) => ({ ...f, customLinks: [...f.customLinks, { name: "", url: "" }] }));
  }

  function updateCustomLink(index: number, field: keyof CustomLink, value: string) {
    setForm((f) => ({
      ...f,
      customLinks: f.customLinks.map((l, i) => (i === index ? { ...l, [field]: value } : l)),
    }));
  }

  function removeCustomLink(index: number) {
    setForm((f) => ({ ...f, customLinks: f.customLinks.filter((_, i) => i !== index) }));
  }

  async function fetchLikutimName() {
    const m = form.likutimLink.match(/\/([A-Za-z0-9]+)(?:[?#].*)?$/);
    if (!m) return;
    setFetchingLikutim(true);
    try {
      const res = await fetch(`/api/km/content-unit-name?uid=${m[1]}`);
      if (res.ok) {
        const { name } = await res.json();
        set("likutimName", name);
      }
    } finally {
      setFetchingLikutim(false);
    }
  }

  async function handleSave() {
    setSaving(true);
    try {
      const data: Record<string, unknown> = {
        label: form.label || null,
        durationSec: (() => { const s = parseDurationToSec(form.durationMin); return s != null ? s : (parseInt(form.durationMin) * 60 || null); })(),
        notes: form.notes || null,
        narratorScript: form.narratorScript || null,
        transitionType: form.transitionType || null,
        studyMaterialLink: form.studyMaterialLink || null,
        studyMaterialSourceRef: form.studyMaterialSourceRef || null,
        studyMaterialSourceId: form.studyMaterialSourceId || null,
        lineupLink: form.lineupLink || null,
        slidesLink: form.slidesLink || null,
        mediaCode: form.mediaCode || null,
        recordedLessonLink: form.recordedLessonLink || null,
        startTimecode: form.startTimecode || null,
        endTimecode: form.endTimecode || null,
        openingWords: form.openingWords || null,
        closingWords: form.closingWords || null,
        hasSubtitles: form.hasSubtitles,
        hasWorkshopQuestions: form.hasWorkshopQuestions,
        language: form.language || null,
        lessonId: form.lessonId ?? null,
        lessonPartId: form.lessonPartId ?? null,
        chevrutaPartners: form.chevrutaPartners
          ? JSON.stringify(form.chevrutaPartners.split(",").map((s: string) => s.trim()).filter(Boolean))
          : null,
        groupLeader: form.groupLeader || null,
        likutimLink: form.likutimLink || null,
        likutimName: form.likutimName || null,
        customLinks: stringifyCustomLinks(form.customLinks),
        contactPerson: form.contactPerson || null,
        holidayTag: form.holidayTag || null,
        partNumber: form.partNumber ? parseInt(form.partNumber) : null,
        parentSlotId: form.parentSlotId || null,
        partType: form.partType || null,
      };
      await onSave(data as Partial<SlotWithLesson>);
      // Persist transcription link back to the lesson if it changed
      const lessonId = form.lessonId ?? slot.lessonId;
      const origLink = slot.lesson?.transcriptionLink ?? "";
      if (lessonId && form.transcriptionLink !== origLink) {
        await fetch(`/api/lessons/${lessonId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ transcriptionLink: form.transcriptionLink || null }),
        });
      }
      onClose();
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveAsComponent() {
    if (!componentName.trim()) return;
    setSavingComponent(true);
    setComponentSaved(null);
    try {
      const durationSec = (() => { const s = parseDurationToSec(form.durationMin); return s != null ? s : (parseInt(form.durationMin) * 60 || null); })();
      const res = await fetch("/api/components", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: componentName.trim(),
          category: componentCategory,
          slotType: slot.slotType,
          defaultLabel: form.label || null,
          defaultDurationSec: durationSec,
          defaultNarratorScript: form.narratorScript || null,
          defaultTransitionType: form.transitionType || null,
          defaultMediaCode: form.mediaCode || null,
          defaultLanguage: form.language || null,
          defaultHasSubtitles: form.hasSubtitles,
          defaultHasWorkshopQuestions: form.hasWorkshopQuestions,
          defaultNotes: form.notes || null,
          defaultPartNumber: form.partNumber ? parseInt(form.partNumber) : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setComponentSaved(data.error ?? "שגיאה");
      } else {
        setComponentSaved("✓ נשמר בהצלחה");
        setComponentName("");
      }
    } finally {
      setSavingComponent(false);
    }
  }

  const t = slot.slotType;
  const typeLabel = SLOT_TYPE_LABELS[t] ?? t;

  const hasNarrator = ["narrator_announcement", "narrator_read", "lesson_preparation"].includes(t);
  const hasRecording = ["recorded_lesson", "conversations_on_way"].includes(t);
  const hasTimecodes = hasRecording;
  const hasMedia = ["acapella", "song", "slide_melodies"].includes(t);
  const hasTransition = t === "transition";
  const hasGroup = ["chevruta", "group_study"].includes(t);
  const hasPartNumber = t === "part_header";
  const hasDuration = !hasRecording && t !== "part_header";
  const isLiveContent = ["building_spiritual_society", "study_between_friends", "management"].includes(t);
  const isArticle = t === "article_reading";
  const oldSongContent = t === "song" ? songOldContent(slot) : "";

  return (
    <>
      <Sheet open={open} onOpenChange={(v) => !v && onClose()}>
        <SheetContent className="overflow-y-auto">
          <SheetHeader>
            <SheetTitle>{typeLabel}</SheetTitle>
          </SheetHeader>

          <div className="space-y-4">
            {/* Label override */}
            <Field label="כותרת מותאמת">
              <Input value={form.label} onChange={(e) => set("label", e.target.value)} placeholder={typeLabel} />
            </Field>

            {/* Type — a study.kli.one template id; its label is this slot's title when syncing to study-materials */}
            <Field label="סוג">
              <select
                value={form.partType}
                onChange={(e) => set("partType", e.target.value)}
                className="flex h-8 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">סוג — ללא</option>
                {templateOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>{opt.label}</option>
                ))}
              </select>
            </Field>

            {/* Part number */}
            {hasPartNumber && (
              <Field label="מספר חלק">
                <Input type="number" value={form.partNumber} onChange={(e) => set("partNumber", e.target.value)} dir="ltr" className="w-24" />
              </Field>
            )}

            {/* Nest under another slot */}
            {t !== "part_header" && (
              <Field label="קנן תחת פריט">
                <select
                  value={form.parentSlotId}
                  onChange={(e) => set("parentSlotId", e.target.value)}
                  className="flex h-8 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="">ללא — ברמה עליונה</option>
                  {allSlots
                    .filter((s) => s.id !== slot.id && !s.parentSlotId && s.slotType !== "part_header")
                    .map((s) => (
                      <option key={s.id} value={s.id}>{itemLabel(s)}</option>
                    ))}
                </select>
              </Field>
            )}

            {/* Content / narrator script — shown for all types but songs, which have only a code */}
            {t !== "song" && <Field label={hasNarrator ? "תוכן / טקסט קריין" : "תוכן"}>
              <Textarea rows={hasNarrator ? 6 : 3} value={form.narratorScript} onChange={(e) => set("narratorScript", e.target.value)} />
              {hasNarrator && slot.id && (
                <div className="mt-1 flex items-center gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={generateIntro} disabled={genIntro}>
                    {genIntro && <Loader2 className="h-3 w-3 animate-spin" />} התאם לשיעור / מאמר הבא
                  </Button>
                  {introError && <span className="text-xs text-red-600">{introError}</span>}
                </div>
              )}
            </Field>}

            {/* Transition type */}
            {hasTransition && (
              <Field label="סוג מעברון">
                <select
                  value={form.transitionType}
                  onChange={(e) => set("transitionType", e.target.value)}
                  className="flex h-8 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="">בחר סוג</option>
                  {(Object.keys(TRANSITION_LABELS) as TransitionType[]).map((k) => (
                    <option key={k} value={k}>{TRANSITION_LABELS[k]}</option>
                  ))}
                </select>
              </Field>
            )}

            {/* Recorded lesson picker */}
            {hasRecording && (
              <Field label="שיעור מהספרייה">
                {lesson ? (
                  <div className="border border-border rounded-md p-3 space-y-1">
                    <p className="text-sm font-medium">{lesson.sourceRef ?? "—"}</p>
                    {lesson.recordingDate && (
                      <p className="text-xs text-muted-foreground tabular-nums">{lesson.recordingDate.slice(0, 10)}</p>
                    )}
                    {lesson.articleSourceRef && (
                      <p className="text-xs text-blue-600">{lesson.articleSourceRef}</p>
                    )}
                    <Button variant="outline" size="sm" onClick={() => setPickerOpen(true)}>החלף שיעור</Button>
                  </div>
                ) : (
                  <Button variant="outline" onClick={() => setPickerOpen(true)}>בחר שיעור מהספרייה</Button>
                )}
              </Field>
            )}

            {/* Timecodes */}
            {hasTimecodes && (
              <div className="grid grid-cols-2 gap-3">
                <Field label="החל מדקה">
                  <Input value={form.startTimecode} onChange={(e) => set("startTimecode", e.target.value)} placeholder="00:00:00" dir="ltr" />
                </Field>
                <Field label="עד דקה">
                  <Input
                    value={form.endTimecode}
                    onChange={(e) => set("endTimecode", e.target.value)}
                    placeholder={lesson?.videoDurationSec ? formatDurationSec(lesson.videoDurationSec) : "00:00:00"}
                    dir="ltr"
                  />
                </Field>
                <Field label="דבר המתחיל">
                  <Textarea rows={2} value={form.openingWords} onChange={(e) => set("openingWords", e.target.value)} />
                </Field>
                <Field label="דברי סיום">
                  <Textarea rows={2} value={form.closingWords} onChange={(e) => set("closingWords", e.target.value)} />
                </Field>
              </div>
            )}

            {/* Recording link */}
            {hasRecording && (
              <Field label="קישור לשיעור מוקלט">
                <Input value={form.recordedLessonLink} onChange={(e) => set("recordedLessonLink", e.target.value)} dir="ltr" />
              </Field>
            )}

            {/* Transcription link — editable, saved back to the lesson */}
            {hasRecording && lesson && (
              <Field label="לינק לתמליל">
                <Input value={form.transcriptionLink} onChange={(e) => set("transcriptionLink", e.target.value)} dir="ltr" placeholder="https://..." />
              </Field>
            )}

            {/* Media code */}
            {hasMedia && (
              <Field label="קוד מדיה / ניתוב">
                <Input value={form.mediaCode} onChange={(e) => set("mediaCode", e.target.value)} dir="ltr" placeholder="404_Acapella_Kave el ha shem" />
                {oldSongContent && (
                  <p className="text-xs text-amber-700">בתוכן הישן רשום: {oldSongContent}. אחרי שמירה יישאר רק הקוד.</p>
                )}
              </Field>
            )}

            {/* Duration */}
            {hasDuration && (
              <Field label="משך (HH:MM:SS)">
                <Input value={form.durationMin} onChange={(e) => set("durationMin", e.target.value)} placeholder="00:03:00" dir="ltr" className="w-32" />
              </Field>
            )}

            {/* Article reading: source search + word count */}
            {isArticle && (
              <>
                <Field label="מקור (חיפוש בקבלה מדיה)">
                  {form.studyMaterialSourceRef ? (
                    <div className="space-y-1.5 w-full min-w-0">
                      <div className="flex items-center gap-2 rounded-md bg-muted px-3 py-2 w-full min-w-0 overflow-hidden">
                        <span className="text-xs truncate flex-1 min-w-0" title={form.studyMaterialSourceRef}>{form.studyMaterialSourceRef}</span>
                        <button type="button" className="text-muted-foreground hover:text-foreground shrink-0 text-xs" onClick={() => { set("studyMaterialSourceRef", ""); set("studyMaterialLink", ""); set("studyMaterialSourceId", ""); setWordCount(""); set("durationMin", ""); }}>✕</button>
                      </div>
                      <Input value={form.studyMaterialLink} onChange={(e) => set("studyMaterialLink", e.target.value)} dir="ltr" className="text-xs h-7 w-full" placeholder="https://..." />
                    </div>
                  ) : (
                    <SourceSearch
                      onSelect={async (s) => {
                        set("label", s.title.split("|").pop()?.trim() ?? s.title);
                        set("studyMaterialSourceRef", s.title);
                        set("studyMaterialLink", s.url);
                        set("studyMaterialSourceId", s.id);
                        try {
                          const r = await fetch(`/api/km/source-wordcount?source_id=${encodeURIComponent(s.id)}`);
                          const data = await r.json();
                          if (data.wordCount) setWordCount(String(data.wordCount));
                          if (data.durationSec) set("durationMin", formatDurationSec(data.durationSec));
                        } catch { /* silent */ }
                      }}
                    />
                  )}
                  {!form.studyMaterialSourceRef && form.studyMaterialLink && (
                    <div className="flex items-center gap-2 mt-1.5">
                      <Input value={form.studyMaterialLink} onChange={(e) => set("studyMaterialLink", e.target.value)} dir="ltr" className="text-xs h-7 flex-1" placeholder="https://..." />
                      <button type="button" className="text-muted-foreground hover:text-foreground shrink-0 text-xs" onClick={() => { set("studyMaterialLink", ""); set("studyMaterialSourceId", ""); }}>✕</button>
                    </div>
                  )}
                </Field>
                <Field label="מספר מילים">
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      value={wordCount}
                      onChange={(e) => {
                        setWordCount(e.target.value);
                        const wc = parseInt(e.target.value) || 0;
                        if (wc > 0) set("durationMin", formatDurationSec(Math.round(wc / 77 * 60)));
                      }}
                      dir="ltr"
                      className="w-28"
                      placeholder="1500"
                    />
                    <span className="text-xs text-muted-foreground">מילים (77 מילה/דקה)</span>
                  </div>
                </Field>
              </>
            )}

            {/* Live content fields */}
            {isLiveContent && (
              <>
                <Field label="מנחים">
                  <Input value={form.groupLeader} onChange={(e) => set("groupLeader", e.target.value)} placeholder="שם המנחה / המנחים" />
                </Field>

                <Field label="חומר לימוד — חיפוש מקור בקבלה מדיה">
                  <SourceSearch
                    onSelect={(s) => {
                      set("studyMaterialSourceRef", s.title);
                      set("studyMaterialLink", s.url);
                      set("studyMaterialSourceId", s.id);
                    }}
                  />
                  {form.studyMaterialSourceRef && (
                    <div className="flex items-center gap-2 rounded-md bg-muted px-3 py-2 mt-1 overflow-hidden w-full">
                      <span className="text-xs truncate flex-1 w-0" title={form.studyMaterialSourceRef}>{form.studyMaterialSourceRef}</span>
                      <button
                        type="button"
                        className="text-muted-foreground hover:text-foreground shrink-0 text-xs leading-none"
                        onClick={() => { set("studyMaterialSourceRef", ""); set("studyMaterialLink", ""); }}
                      >
                        ✕
                      </button>
                    </div>
                  )}
                  <Input value={form.studyMaterialLink} onChange={(e) => set("studyMaterialLink", e.target.value)} dir="ltr" className="text-xs h-7 mt-1" placeholder="https://..." />
                </Field>
              </>
            )}

            {/* Study material — available for every slot type */}
            {t !== "part_header" && (
              <>
                <Field label="לינק ללינאפ">
                  <LineupLinkPicker value={form.lineupLink} onChange={(v) => set("lineupLink", v)} />
                </Field>

                <Field label="קישור שקופיות">
                  <div className="flex gap-1.5">
                    <Input value={form.slidesLink} onChange={(e) => set("slidesLink", e.target.value)} dir="ltr" placeholder="https://..." className="flex-1" />
                    {form.slidesLink && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-9 w-9 shrink-0 text-muted-foreground hover:text-destructive"
                        onClick={() => set("slidesLink", "")}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </Field>

                {!isArticle && !isLiveContent && (
                  <Field label="קישור חומר לימוד">
                    <Input value={form.studyMaterialLink} onChange={(e) => set("studyMaterialLink", e.target.value)} dir="ltr" placeholder="https://..." />
                  </Field>
                )}

                <Field label="ליקוטים">
                  <div className="flex gap-2">
                    <Input
                      value={form.likutimLink}
                      onChange={(e) => set("likutimLink", e.target.value)}
                      dir="ltr"
                      placeholder="https://kabbalahmedia.info/he/likutim/..."
                      className="flex-1"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={fetchLikutimName}
                      disabled={fetchingLikutim || !form.likutimLink}
                    >
                      {fetchingLikutim ? <Loader2 className="h-3 w-3 animate-spin" /> : "טען שם"}
                    </Button>
                  </div>
                  {form.likutimName && (
                    <p className="text-xs text-muted-foreground mt-1">{form.likutimName}</p>
                  )}
                </Field>

                <Field label="חומר לימוד נוסף — קישורים מותאמים">
                  <div className="flex flex-col gap-2">
                    {form.customLinks.map((link, i) => (
                      <div key={i} className="flex gap-2">
                        <Input
                          value={link.name}
                          onChange={(e) => updateCustomLink(i, "name", e.target.value)}
                          placeholder="שם התצוגה"
                          className="w-32"
                        />
                        <Input
                          value={link.url}
                          onChange={(e) => updateCustomLink(i, "url", e.target.value)}
                          dir="ltr"
                          placeholder="https://..."
                          className="flex-1"
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-9 w-9 shrink-0 text-muted-foreground hover:text-destructive"
                          onClick={() => removeCustomLink(i)}
                        >
                          <X className="h-4 w-4" />
                        </Button>
                      </div>
                    ))}
                    <Button type="button" variant="outline" size="sm" className="self-start" onClick={addCustomLink}>
                      <Plus className="h-3 w-3 me-1" />
                      הוסף קישור
                    </Button>
                  </div>
                </Field>
              </>
            )}

            {/* Group leader / partners */}
            {hasGroup && (
              <>
                <Field label="מוביל / מנחה">
                  <Input value={form.groupLeader} onChange={(e) => set("groupLeader", e.target.value)} placeholder="אורן וגלעד" />
                </Field>
                <Field label="איש קשר">
                  <Input value={form.contactPerson} onChange={(e) => set("contactPerson", e.target.value)} />
                </Field>
                {t === "chevruta" && (
                  <Field label="חברותא (מופרד בפסיק)">
                    <Input value={form.chevrutaPartners} onChange={(e) => set("chevrutaPartners", e.target.value)} placeholder="ישראל, משה" />
                  </Field>
                )}
              </>
            )}

            {/* Flags */}
            <div className="flex gap-6">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={form.hasSubtitles} onChange={(e) => set("hasSubtitles", e.target.checked)} className="rounded" />
                כתוביות
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={form.hasWorkshopQuestions} onChange={(e) => set("hasWorkshopQuestions", e.target.checked)} className="rounded" />
                שאלות סדנה
              </label>
            </div>

            {/* Notes */}
            <Field label="הערות">
              <Textarea rows={2} value={form.notes} onChange={(e) => set("notes", e.target.value)} />
            </Field>
          </div>

          {/* Save as component */}
          {saveAsComponent ? (
            <div className="border border-border rounded-lg p-3 space-y-2 bg-muted/40">
              <p className="text-xs font-medium">שמור כרכיב חדש</p>
              <div className="flex gap-2">
                <Input
                  value={componentName}
                  onChange={(e) => setComponentName(e.target.value)}
                  placeholder="שם הרכיב"
                  className="h-8 text-sm flex-1"
                  autoFocus
                />
                <select
                  value={componentCategory}
                  onChange={(e) => setComponentCategory(e.target.value)}
                  className="h-8 rounded border border-input bg-background px-2 text-sm"
                >
                  {COMPONENT_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </select>
              </div>
              {componentSaved && (
                <p className={`text-xs ${componentSaved.startsWith("✓") ? "text-green-600" : "text-destructive"}`}>
                  {componentSaved}
                </p>
              )}
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setSaveAsComponent(false)} className="text-xs">ביטול</Button>
                <Button size="sm" onClick={handleSaveAsComponent} disabled={savingComponent || !componentName.trim()} className="text-xs">
                  {savingComponent ? <Loader2 className="h-3 w-3 animate-spin" /> : "שמור רכיב"}
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="ghost" size="sm" className="text-xs text-muted-foreground w-full" onClick={() => setSaveAsComponent(true)}>
              + שמור כרכיב
            </Button>
          )}

          <SheetFooter>
            <Button variant="outline" onClick={onClose}>ביטול</Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
              שמור
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <LessonPicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onSelect={(l, part) => {
          setLesson(l);
          setForm((f) => ({
            ...f,
            lessonId: l.id,
            lessonPartId: part?.id ?? null,
            label: f.label || (part ? `${l.sourceRef ?? ""} - חלק ${part.partNumber}` : l.sourceRef) || "",
            recordedLessonLink: f.recordedLessonLink || l.kmPageLink || "",
            studyMaterialLink: f.studyMaterialLink || l.articleSourceLink || "",
            startTimecode: part?.startTimecode || f.startTimecode || "00:00:00",
            endTimecode: part?.endTimecode || f.endTimecode || "",
            transcriptionLink: f.transcriptionLink || l.transcriptionLink || "",
          }));
        }}
      />
    </>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      {children}
    </div>
  );
}
