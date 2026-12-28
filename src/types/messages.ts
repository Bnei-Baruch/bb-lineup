/** A closing message as the entry screen edits it. */
export interface MessageDto {
  id: string;
  title: string;
  text: string;
  slideFile: string | null;
  daysOfWeek: number[];
  startDate: string;
  endDate: string;
  skipDates: string[];
  sortOrder: number;
  updatedBy: string | null;
}

/** A message as one day shows it: the date words are already filled in. */
export interface DayMessage {
  id: string;
  title: string;
  text: string;
  slideFile: string | null;
}

export interface CalendarDay {
  date: string;
  dow: number;
  messages: { id: string; title: string; hasSlide: boolean }[];
  /** ok: the day's lineup shows them; missing: built, but has no closing slot; unbuilt: no lineup yet */
  lineup: "ok" | "missing" | "unbuilt";
}

/** A day's messages as its order dialog edits them. */
export interface DayOrder {
  items: { id: string; title: string; hidden: boolean }[];
  /** the day has its own order */
  custom: boolean;
}
