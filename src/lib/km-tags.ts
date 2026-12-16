import type { KmContentUnit } from "./km-client";

const KM_BASE = "https://kabbalahmedia.info";

interface TagNode { id: string; label?: string; children?: TagNode[] }

/** Normalised holiday key per KM holiday tag id (children of "חגים ומועדים של ישראל"). */
export const HOLIDAY_TAG_KEYS: Record<string, string> = {
  RWqjxgkj: "pesach",
  Q2ZFsb9a: "sukkot",
  ZjqGWdYE: "purim",
  rxNl0zXg: "hanukkah",
  PkEfPB9i: "rosh-hashana",
  oXRmGfzj: "yom-kippur",
  MyLcuAgH: "shavuot",
  SuqPuYoZ: "tu-bishvat",
  aG35w3xs: "tu-beav",
  arE77pz5: "lag-baomer",
};

export interface KmTag { id: string; label: string; path: string }

let cache: { at: number; labels: Map<string, string>; list: KmTag[] } | null = null;

async function load(): Promise<{ labels: Map<string, string>; list: KmTag[] }> {
  if (cache && Date.now() - cache.at < 24 * 3600_000) return cache;
  const labels = new Map<string, string>();
  const list: KmTag[] = [];
  try {
    const res = await fetch(`${KM_BASE}/backend/tags?ui_language=he`, { signal: AbortSignal.timeout(20000), cache: "no-store" });
    if (res.ok) {
      const walk = (nodes: TagNode[], parents: string[]) => {
        for (const n of nodes) {
          if (n.label) { labels.set(n.id, n.label); list.push({ id: n.id, label: n.label, path: parents.join(" › ") }); }
          if (n.children) walk(n.children, n.label ? [...parents, n.label] : parents);
        }
      };
      walk(await res.json(), []);
    }
  } catch { /* the cache keeps serving the last good tree */ }
  if (labels.size > 0) cache = { at: Date.now(), labels, list };
  return cache ?? { labels, list };
}

async function labelMap(): Promise<Map<string, string>> {
  return (await load()).labels;
}

/**
 * Every holiday-ish tag in the catalogue (anything under "חגים ומועדים…", Israeli or international),
 * keyed by tag id. Known holidays keep their normalised key; others use their label as the key.
 */
export async function holidayCatalogue(): Promise<{ keyById: Map<string, string>; keys: { key: string; label: string }[] }> {
  const keyById = new Map<string, string>();
  const keys: { key: string; label: string }[] = [];
  for (const t of (await load()).list) {
    const known = HOLIDAY_TAG_KEYS[t.id];
    if (!known && !t.path.includes("חגים ומועדים")) continue;
    const key = known ?? t.label;
    keyById.set(t.id, key);
    keys.push({ key, label: t.label });
  }
  // KM unreachable and nothing cached: still know the main holidays, so holiday lessons are never
  // mistaken for ordinary material.
  if (keyById.size === 0) for (const [id, key] of Object.entries(HOLIDAY_TAG_KEYS)) keyById.set(id, key);
  return { keyById, keys };
}

/** Holiday keys of a lesson's stored tag ids, using the full holiday catalogue. */
export function holidayKeysFrom(kmTagIds: string | null | undefined, keyById: Map<string, string>): string[] {
  let ids: string[] = [];
  if (kmTagIds) { try { ids = JSON.parse(kmTagIds); } catch { ids = []; } }
  return Array.from(new Set(ids.map((i) => keyById.get(i)).filter((x): x is string => !!x)));
}

/** The full KM tag catalogue (the only tags a lesson may carry), with each tag's parent path. */
export async function allTags(): Promise<KmTag[]> {
  return (await load()).list;
}

/** Human labels for tag ids (unknown ids are dropped). */
export async function tagLabels(ids: string[]): Promise<string[]> {
  const m = await labelMap();
  return ids.map((i) => m.get(i)).filter((x): x is string => !!x);
}

/** Holiday keys (pesach, purim, …) a lesson's stored tag ids refer to. */
export function holidayKeysOf(kmTagIds: string | string[] | null | undefined): string[] {
  let ids: string[] = [];
  if (Array.isArray(kmTagIds)) ids = kmTagIds;
  else if (kmTagIds) { try { ids = JSON.parse(kmTagIds); } catch { ids = []; } }
  return Array.from(new Set(ids.map((i) => HOLIDAY_TAG_KEYS[i]).filter(Boolean)));
}

/**
 * Lesson columns for a fetched KM unit's tags: the ids (source of truth), the sync stamp, and the
 * human labels mirrored into `tags` (a searchable text copy: tags come only from KM, never typed).
 */
export async function kmTagFields(unit: Pick<KmContentUnit, "tags">) {
  const ids = unit.tags ?? [];
  const labels = await tagLabels(ids);
  return {
    kmTagIds: JSON.stringify(ids),
    kmTagsSyncedAt: new Date(),
    // Only mirror labels when KM has tags: a unit without tags must not blank a lesson's existing text.
    ...(ids.length > 0 && labels.length === ids.length ? { tags: labels.join(", ") } : {}),
  };
}
