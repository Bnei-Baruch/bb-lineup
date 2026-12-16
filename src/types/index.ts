export type ApprovalStatus = "pending" | "approved";

/** Slot types whose duration comes from the linked lesson's video */
export const LESSON_SLOT_TYPES: SlotType[] = ["recorded_lesson", "conversations_on_way"];

export type SlotType =
  | "narrator_announcement"
  | "narrator_read"
  | "lesson_preparation"
  | "transition"
  | "article_reading"
  | "workshop"
  | "recorded_lesson"
  | "acapella"
  | "song"
  | "study_between_friends"
  | "building_spiritual_society"
  | "conversations_on_way"
  | "zohar_for_people"
  | "closing"
  | "slide_melodies"
  | "part_header"
  | "holiday_study"
  | "chevruta"
  | "group_study"
  | "management"
  | "custom";

/** The "main parts" of a lesson shown in the future-planning views — the content itself,
 *  not narrator/transition/music filler or structural rows. */
export const MAIN_SLOT_TYPES: SlotType[] = [
  "recorded_lesson",
  "conversations_on_way",
  "article_reading",
  "zohar_for_people",
  "workshop",
  "study_between_friends",
  "building_spiritual_society",
  "holiday_study",
];

export function isMainSlot(slotType: string): boolean {
  return (MAIN_SLOT_TYPES as string[]).includes(slotType);
}

export const SLOT_TYPE_LABELS: Record<SlotType, string> = {
  narrator_announcement: "הודעת קריין",
  narrator_read: "קריין",
  lesson_preparation: "הכנה לשיעור",
  transition: "מעברון",
  article_reading: "קריאת מאמר",
  workshop: "סדנה",
  recorded_lesson: "שיעור מוקלט",
  acapella: "אקפלה",
  song: "שיר",
  study_between_friends: "לימוד בין חברים",
  building_spiritual_society: "בונים חברה רוחנית",
  conversations_on_way: "שיחות על הדרך",
  zohar_for_people: "זוהר לעם",
  closing: "סגיר",
  slide_melodies: "שקופית + ניגונים",
  part_header: "כותרת חלק",
  holiday_study: "חומר לימוד",
  chevruta: "לימוד בחברותא",
  group_study: "לימוד קבוצתי",
  management: "הנהלה",
  custom: "פריט מותאם",
};

export const SLOT_TYPE_COLORS: Record<SlotType, string> = {
  narrator_announcement: "border-orange-300 bg-orange-50",
  narrator_read: "border-orange-400 bg-orange-50",
  lesson_preparation: "border-sky-300 bg-sky-50",
  transition: "border-slate-400 bg-slate-50",
  article_reading: "border-blue-400 bg-blue-50",
  workshop: "border-rose-400 bg-rose-50",
  recorded_lesson: "border-purple-400 bg-purple-50",
  acapella: "border-pink-300 bg-pink-50",
  song: "border-pink-400 bg-pink-50",
  study_between_friends: "border-emerald-400 bg-emerald-50",
  building_spiritual_society: "border-green-400 bg-green-50",
  conversations_on_way: "border-violet-400 bg-violet-50",
  zohar_for_people: "border-indigo-400 bg-indigo-50",
  closing: "border-gray-500 bg-gray-100",
  slide_melodies: "border-fuchsia-300 bg-fuchsia-50",
  part_header: "border-yellow-500 bg-yellow-100",
  holiday_study: "border-amber-400 bg-amber-50",
  chevruta: "border-green-400 bg-green-50",
  group_study: "border-teal-400 bg-teal-50",
  management: "border-cyan-500 bg-cyan-50",
  custom: "border-gray-400 bg-gray-50",
};

// Grouped for AddSlotMenu and ComponentForm
export const SLOT_TYPE_GROUPS: { label: string; types: SlotType[] }[] = [
  {
    label: "קריין והודעות",
    types: ["narrator_announcement", "narrator_read", "lesson_preparation"],
  },
  {
    label: "שיעור",
    types: ["article_reading", "recorded_lesson", "conversations_on_way", "zohar_for_people"],
  },
  {
    label: "תוכן חי",
    types: ["workshop", "study_between_friends", "building_spiritual_society", "management"],
  },
  {
    label: "מוזיקה ומעברונים",
    types: ["transition", "acapella", "song", "slide_melodies"],
  },
  {
    label: "מבנה",
    types: ["part_header", "closing", "holiday_study", "custom"],
  },
];

export type TransitionType =
  | "tes"
  | "rabash"
  | "bonim_chevra"
  | "baal_hasulam"
  | "zohar"
  | "limud_bein_chaverim"
  | "regular";

export const TRANSITION_LABELS: Record<TransitionType, string> = {
  tes: "תלמוד עשר הספירות",
  rabash: "כתבי רב״ש",
  bonim_chevra: "בונים חברה רוחנית",
  baal_hasulam: "כתבי בעל הסולם",
  zohar: "זוהר",
  limud_bein_chaverim: "לימוד בין חברים",
  regular: "רגיל",
};

export const COMPONENT_CATEGORIES = [
  { value: "narrator", label: "קריין והודעות" },
  { value: "transition", label: "מעברונים" },
  { value: "live_content", label: "תוכן חי" },
  { value: "workshop", label: "סדנה" },
  { value: "music", label: "מוזיקה" },
  { value: "header", label: "כותרות" },
  { value: "custom", label: "אחר" },
] as const;

export type ComponentCategory = (typeof COMPONENT_CATEGORIES)[number]["value"];

// Predefined לינק ללינאפ options for "תוכן חי" (live_content) components/slots
export const LIVE_CONTENT_LINEUP_LINKS: { label: string; url: string }[] = [
  { label: "יום א", url: "https://docs.google.com/document/d/1e8TYHCjPtRyFXwSQE3iJhNbfDQmj-ZYsbV_JLDF4dV4/edit?tab=t.0" },
  { label: "יום ב", url: "https://docs.google.com/document/d/1tOAf-84e-d3tGbguXF4v2c6kdNnYga44UFXWCgbzhU0/edit?tab=t.0" },
  { label: "יום ג", url: "https://docs.google.com/document/d/1UbpzYcLylnoIBnULYwNeZpvzdPbaQ82DJTpk0hhI5Wo/edit?tab=t.0" },
  { label: "יום ד", url: "https://docs.google.com/document/d/1sOCsdUQ6YvoQDV1-yfdPhqqReQTSZEirZXLwf1kY8-M/edit?tab=t.0" },
  { label: "יום ה", url: "https://docs.google.com/document/u/3/d/1kfODAzIzvUzlLXl7t5WQDqhY4taaE1V0UBFaIRSO1oA/edit?tab=t.0" },
  { label: "יום ו", url: "https://docs.google.com/document/d/1dGUFqkTC1xv-XTn1tgOFyjaLmb4fH_fjEaGYmjHU95k/edit?tab=t.0" },
  { label: "שבת בוקר", url: "https://docs.google.com/document/d/1QtTvd25yaqmW_eMUP0OauuDbgFES2tgaWGXuNVRD86g/edit?tab=t.0" },
  { label: "שבת צהריים", url: "https://docs.google.com/document/d/13UBuXScJK_3N1ZdF5U1EYJqpMfjF3UjwiXvnLo-XNrk/edit?tab=t.0" },
];

export interface LessonSummary {
  id: string;
  sourceRef: string | null;
  articleSourceRef: string | null;
  narratorName: string | null;
  recordingDate: string | null;
  videoDurationSec: number | null;
  articleReadingMin: number | null;
  articleReadingSec: number | null;
  approvalStatus: string;
  tags: string | null;
  seriesId: string | null;
  series: { playoutCode: string | null; consumptionMode: ConsumptionMode } | null;
  kmPageLink: string | null;
  videoLink: string | null;
  articleSourceLink: string | null;
  transcriptionLink: string | null;
  startTimecode: string | null;
  endTimecode: string | null;
  /** Only populated by Library routes — scheduling-side lesson lookups don't select this. */
  parts?: LessonPartSummary[];
}

export interface LessonPartSummary {
  id: string;
  partNumber: number;
  startTimecode: string | null;
  endTimecode: string | null;
  broadcastDate: string | null;
  openingStatement: string | null;
  closingStatement: string | null;
  notes: string | null;
}

export interface SlotWithLesson {
  id: string;
  dayId: string;
  slotType: SlotType;
  sortOrder: number;
  label: string | null;
  durationSec: number | null;
  lessonId: string | null;
  lesson: LessonSummary | null;
  lessonPartId: string | null;
  lessonPart: LessonPartSummary | null;
  partNumber: number | null;
  narratorScript: string | null;
  transitionType: string | null;
  studyMaterialLink: string | null;
  studyMaterialSourceRef: string | null;
  studyMaterialSourceId: string | null;
  studyMaterialSource: { id?: string; bookSeries?: string | null; bookVolume: number | null; bookPage: number | null; link: string | null } | null;
  mediaCode: string | null;
  lineupLink: string | null;
  slidesLink: string | null;
  likutimLink: string | null;
  likutimName: string | null;
  customLinks: string | null;
  recordedLessonLink: string | null;
  startTimecode: string | null;
  endTimecode: string | null;
  parentSlotId: string | null;
  openingWords: string | null;
  closingWords: string | null;
  hasSubtitles: boolean;
  hasWorkshopQuestions: boolean;
  language: string | null;
  chevrutaPartners: string | null;
  groupLeader: string | null;
  contactPerson: string | null;
  holidayTag: string | null;
  notes: string | null;
  actualBroadcastAt: string | null;
  actualDurationSec: number | null;
  componentId: string | null;
  component: { id: string; name: string; category: string; defaultLineupLink: string | null; defaultSlidesLink: string | null } | null;
  /** Type — a study.kli.one template id. Its resolved label (`partTypeLabel`) is this slot's
   *  title (see src/lib/part-title.ts). One LineupDay/session maps to one study-materials
   *  "event"; its slots map to that event's parts. */
  partType: string | null;
  partTypeLabel?: string | null;
}

export interface DayWithSlots {
  id: string;
  lineupId: string;
  dayOfWeek: number;
  sessionIndex: number;
  sessionLabel: string | null;
  notes: string | null;
  broadcastStartTime: string | null;
  broadcastEndTime: string | null;
  contentStartIndex: number | null;
  contentCutoffIndex: number | null;
  slots: SlotWithLesson[];
}

export interface LineupWithDays {
  id: string;
  weekStart: string;
  notes: string | null;
  days: DayWithSlots[];
}

export type ConsumptionMode = "continuous" | "pickable";

export interface SeriesSummary {
  id: string;
  name: string;
  slug: string;
  color: string | null;
  currentArticleRef: string | null;
  currentLessonRef: string | null;
  currentPage: string | null;
  consumptionMode: ConsumptionMode;
}

export interface ComponentSummary {
  id: string;
  name: string;
  category: string;
  slotType: string;
  sortOrder: number;
  defaultLabel: string | null;
  defaultDurationSec: number | null;
  defaultNarratorScript: string | null;
  defaultTransitionType: string | null;
  defaultMediaCode: string | null;
}

// ─── LineupRuleSet.dayTemplate item shape (v2) ────────────────────────────────
// A "fixed" item has a known duration, authored directly (mirrors the fields a real
// LineupSlot would have). A "dynamic" item's duration is resolved at apply time:
// - contentType "lesson": which series feeds it, and how (continuous vs pickable),
//   comes from that Series' consumptionMode — never duplicated onto the item itself.
// - contentType "live": duration is only known once broadcast, so an authored estimate
//   is required since nothing else can supply one.
export interface FixedTemplateItem {
  kind: "fixed";
  slotType: SlotType;
  componentId?: string;
  label?: string;
  durationSec?: number;
  narratorScript?: string;
  startTimecode?: string;
  endTimecode?: string;
  partNumber?: number;
  transitionType?: string;
  mediaCode?: string;
  language?: string;
  hasSubtitles?: boolean;
  hasWorkshopQuestions?: boolean;
  notes?: string;
  /** A study.kli.one template id — see LineupSlot.partType. Copied onto the created slot at
   *  apply time, same as the other fields on this item. */
  partType?: string;
  /** Nested under the nearest preceding non-nested item (same convention as LineupSlot.parentSlotId
   *  in the day editor - e.g. reading material nested under the live discussion it belongs to, so it
   *  doesn't count as separate broadcast time). Resolved by position at apply time, not by id. */
  nested?: boolean;
}

export interface DynamicLessonTemplateItem {
  kind: "dynamic";
  contentType: "lesson";
  seriesId: string;
  /** When a pickable series' article and video steps sit at different template positions
   *  (e.g. a workshop discussing the article sits between them), each becomes its own item
   *  sharing this seriesId, resolved together as one choice. Omitted for a self-contained
   *  item (a continuous-series segment, or a pickable lesson with no article step at all). */
  part?: "article" | "video";
  /** See FixedTemplateItem.partType. */
  partType?: string;
  /** See FixedTemplateItem.nested. */
  nested?: boolean;
}

export interface DynamicLiveTemplateItem {
  kind: "dynamic";
  contentType: "live";
  slotType: SlotType;
  plannedDurationSec: number;
  label?: string;
  /** See FixedTemplateItem.partType. */
  partType?: string;
  /** A live session's reference doc/link is a fixed-per-weekday constant, not something that
   *  varies week to week — but a single template can be shared across several weekdays (e.g.
   *  "יום שני-חמישי" applies to Monday/Wednesday/Thursday), each needing a different link. Keyed
   *  by dayOfWeek (0=Sun..6=Sat) as a string (JSON object keys are always strings); resolved at
   *  apply time using the day actually being built. */
  lineupLinksByDay?: Record<string, string>;
  /** See FixedTemplateItem.nested. */
  nested?: boolean;
}

export type TemplateItemV2 = FixedTemplateItem | DynamicLessonTemplateItem | DynamicLiveTemplateItem;
