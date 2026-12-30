// Types shared between the review API/server loader and the review UI (all values pre-formatted).

export type ReviewKind = "content" | "censorship" | "technical";

export const CONTENT_STATUSES = ["approved", "rejected"] as const;
export const CENSORSHIP_STATUSES = ["approved", "progress", "edited"] as const;

export const CENSORSHIP_LABELS: Record<string, string> = {
  approved: "מאושר",
  progress: "בטיפול",
  edited: "מצונזר וערוך",
};

export type ChangeKind = "replaced" | "added" | "media_updated" | "times_updated";

export const CHANGE_LABELS: Record<ChangeKind, string> = {
  replaced: "הוחלף שיעור",
  added: "נוסף שיעור",
  media_updated: "עודכנו הקלטה או קישורים",
  times_updated: "עודכנו זמנים",
};

export interface ReviewMarkView {
  status: string | null;
  checked: boolean | null;
  note: string | null;
  markedBy: string;
  markedAt: string; // ISO
  stale: boolean;
  /** censorship / technical: taken from an earlier check of the same recording */
  inherited?: boolean;
}

export interface ReviewChangeView {
  id: string;
  kind: ChangeKind;
  part: number;
  previous: string | null; // human readable "what it was before"
  createdAt: string; // ISO
}

export interface ReviewLinks {
  article?: string | null;
  video?: string | null;
  transcript?: string | null;
}

/** A recording of which only a part is played. */
export interface ReviewSegment {
  label: string | null; // "חלק 1", when the split has a number
  range: string | null; // "00:00:00–00:22:41"
}

export interface ReviewPart1 {
  title: string | null;
  articleName: string | null;
  articlePage: string | null;
  articleDate: string | null; // DD.MM.YYYY
  readingDur: string | null; // HH:MM:SS
  hostNames: string;
  hostSlotIds: string[]; // empty when the part has no host block (most days)
  hostTotal: string | null; // HH:MM:SS, all host blocks of the part summed
  recordedDur: string | null; // total of all recorded segments
  recordedCount: number;
  segments: ReviewSegment[];
  workshopDur: string | null; // total of all timed workshops
  workshopCount: number;
  links: ReviewLinks;
  censorship: ReviewMarkView | null;
  technical: ReviewMarkView | null;
}

export interface ReviewPartN {
  part: number; // 2, 3, ...
  title: string | null;
  source: string | null; // source / lesson / date, one line per recording
  hostNames: string;
  hostSlotIds: string[];
  hostTotal: string | null; // HH:MM:SS, all host blocks (before and after the recording) summed
  recordedDur: string | null; // total of all recorded segments
  recordedCount: number;
  segments: ReviewSegment[];
  links: ReviewLinks;
  censorship: ReviewMarkView | null;
}

export interface ReviewApproval {
  part: number; // 1, 2, ...
  mark: ReviewMarkView | null;
}

export interface ReviewColumn {
  key: string; // `${dayOfWeek}-${sessionIndex}`
  dayId: string | null;
  dayOfWeek: number;
  sessionIndex: number;
  title: string; // "ראשון", "שבת בוקר", ...
  date: string; // DD.MM.YYYY
  prepared: boolean; // has any slots
  approvals: ReviewApproval[]; // one per reviewed part, in order
  part1: ReviewPart1 | null;
  otherParts: ReviewPartN[]; // parts 2 and up, in order
  hostsPlusRecordedDur: string | null; // part 2
  endTime: string | null; // HH:MM:SS
  /** seconds relative to the target end time: >0 means over the target (חריגה), <0 means missing (חסר) */
  overSec: number | null;
  changes: ReviewChangeView[];
}

export interface WeekReview {
  weekStart: string; // YYYY-MM-DD
  rangeLabel: string; // "27.12.2026–02.01.2027"
  startTime: string; // "02:40"
  targetEnd: string; // "05:20"
  columns: ReviewColumn[];
  hasOpenChanges: boolean;
}
