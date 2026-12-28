/**
 * A song has one identifying field: its code (mediaCode, e.g. "117 - Ein Od Milvado"), which the
 * monthly song sheet fills and the PlayDeck check reads. Songs used to have a free "content" text
 * (narratorScript) as well, and the table showed it instead of the code, so the two could name
 * different songs. The code wins; the old content is used only when there is no code.
 */
interface SongFields { mediaCode?: string | null; narratorScript?: string | null }

/** Letters and digits only, so "010 – Lev tahor" and "010 - Lev Tahor" count as the same song. */
const same = (a: string, b: string) => {
  const key = (s: string) => s.toLowerCase().replace(new RegExp("[^\\p{L}\\p{N}]+", "gu"), "");
  return key(a) === key(b);
};

export function songCode(s: SongFields): string {
  return s.mediaCode?.trim() || s.narratorScript?.trim() || "";
}

/** Old content that names something other than the code; "" when there is none. Shown, never dropped silently. */
export function songOldContent(s: SongFields): string {
  const old = s.narratorScript?.trim() ?? "";
  return old && !same(old, songCode(s)) ? old : "";
}
