// events.kli.one — the community events calendar. The feed is one large JSON array
// (no pagination or filters), so we fetch it whole and filter client-side.
const EVENTS_URL = process.env.EVENTS_API_URL ?? "https://events.kli.one/api/events";

export interface RawKliEvent {
  id: string;
  type?: string;
  date?: string;
  endDate?: string;
  startTime?: string;
  endTime?: string;
  title?: Record<string, string>;
  private?: boolean;
  studyLink?: string;
  recurrence?: string;
  recurrenceId?: string;
}

export interface NormalizedEvent {
  id: string;
  type: string;
  date: Date;
  endDate: Date | null;
  startTime: string | null;
  endTime: string | null;
  allDay: boolean;
  titleHe: string | null;
  titleEn: string | null;
  titlesJson: string | null;
  studyLink: string | null;
  isHoliday: boolean;
  regularMode: "skip" | "continue";
  isPrivate: boolean;
}

/** "2:40" -> "02:40"; "" -> null */
export function padTime(t: string | undefined): string | null {
  if (!t) return null;
  const m = t.match(/^(\d{1,2}):(\d{2})/);
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : null;
}

const HOLIDAY_RE =
  /holiday|shavuot|pesach|passover|sukkot|simchat|rosh hashan|yom kippur|purim|hanukk|chanuk|tu b|lag ba|jerusalem day|tish|ט"ו|חג|פסח|שבועות|סוכות|ראש השנה|יום כיפור|פורים|חנוכה|יום ירושלים/i;
const CONGRESS_RE = /congress|conference|convention|retreat|כנס|קונגרס|ריטריט|no broadcast/i;

export function normalizeEvent(raw: RawKliEvent): NormalizedEvent | null {
  if (!raw.id || !raw.date || !/^\d{4}-\d{2}-\d{2}$/.test(raw.date)) return null;
  const startTime = padTime(raw.startTime);
  const endTime = padTime(raw.endTime);
  const allDay = !startTime && !endTime;
  const type = raw.type ?? "regular";
  // Regular recurring items (daily lessons, meals) are already covered by the templates.
  if (type !== "special" && !allDay) return null;

  const titles = raw.title ?? {};
  const titleHe = titles.he ?? null;
  const titleEn = titles.en ?? null;
  const anyTitle = titleHe ?? titleEn ?? Object.values(titles)[0] ?? "";
  const endDate = raw.endDate && raw.endDate !== raw.date ? new Date(raw.endDate + "T00:00:00.000Z") : null;

  const isHoliday = HOLIDAY_RE.test(`${titleHe ?? ""} ${titleEn ?? ""} ${anyTitle}`);
  const looksSpecialProgram = CONGRESS_RE.test(`${titleHe ?? ""} ${titleEn ?? ""} ${anyTitle}`);
  // Only holidays and conventions bring their own material and pause the regular program.
  // Other special events (fasts, meetings, gatherings, multi-day or all-day items) don't.
  const skip = isHoliday || looksSpecialProgram;

  return {
    id: raw.id,
    type,
    date: new Date(raw.date + "T00:00:00.000Z"),
    endDate,
    startTime,
    endTime,
    allDay,
    titleHe,
    titleEn,
    titlesJson: Object.keys(titles).length ? JSON.stringify(titles) : null,
    studyLink: raw.studyLink ?? null,
    isHoliday,
    regularMode: skip ? "skip" : "continue",
    isPrivate: raw.private === true,
  };
}

export async function fetchKliEvents(): Promise<NormalizedEvent[]> {
  const res = await fetch(EVENTS_URL, { cache: "no-store", signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`events.kli.one error: ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data)) throw new Error("events.kli.one: unexpected response shape");
  return (data as RawKliEvent[]).map(normalizeEvent).filter((e): e is NormalizedEvent => e !== null);
}
