import { execFile } from "node:child_process";
import { promisify } from "node:util";

const KM_BASE = "https://kabbalahmedia.info";
const execFileAsync = promisify(execFile);

export interface KmFile {
  id: string;
  name: string;
  language: string;
  mimetype: string;
  type: string;
  duration?: number;
  video_size?: string;
}

export interface KmContentUnit {
  id: string;
  name: string;
  film_date: string;
  duration: number;
  files?: KmFile[];
  sources?: string[];
  /** KabbalaMedia tag ids (holiday etc.) */
  tags?: string[];
}

export interface KmSourceNode {
  id: string;
  name: string;
  full_name?: string;
  parent_id?: string;
  children?: KmSourceNode[];
}

export interface KmSourceResult {
  id: string;
  title: string;
  url: string;
}

/** Parse a kabbalahmedia content unit UID from a URL.
 *  Handles formats like:
 *  - /lessons/HKepmhFZ
 *  - /lessons/cu/HKepmhFZ
 *  - /programs/cu/HKepmhFZ
 */
export function parseKmUid(url: string): string | null {
  // Match the ID that comes after /cu/ in any kabbalahmedia URL
  const cuMatch = url.match(/\/cu\/([A-Za-z0-9_-]+)/);
  if (cuMatch) return cuMatch[1];
  // Fallback: last path segment before query string (for bare /lessons/UID format)
  const fallback = url.match(
    /kabbalahmedia\.info\/(?:[a-z]{2}\/)?(?:lessons|programs|events|plays|video)\/([A-Za-z0-9_-]+)(?:[?#]|$)/
  );
  return fallback ? fallback[1] : null;
}

/** Fetch a content unit with files and sources from kmedia backend. Cached for an hour by
 *  default (bulk imports fetch many units and shouldn't hammer their API) — pass `noCache` for
 *  a single-lesson lookup an editor is actively iterating on, where fresh data matters more. */
export async function fetchContentUnit(uid: string, opts: { noCache?: boolean } = {}): Promise<KmContentUnit> {
  const res = await fetch(
    `${KM_BASE}/backend/content_units/${uid}?with_files=true&with_sources=true&ui_language=he&content_languages=he`,
    opts.noCache ? { cache: "no-store" } : { next: { revalidate: 3600 } }
  );
  if (!res.ok) throw new Error(`kmedia content_units error: ${res.status}`);
  return res.json();
}

/** Return the kmedia frontend link for the first source ID, or null */
export function extractSourceLink(sources: string[] | undefined): { id: string; url: string } | null {
  const id = sources?.[0];
  if (!id) return null;
  return { id, url: `${KM_BASE}/sources/${id}` };
}

/** Find the mp4 video file in the given language, if any — browsers can't play the .wmv files
 *  some legacy content units have as their only video in a language, so mp4 is required for
 *  anything we embed. Defaults to Hebrew; pass e.g. "ru" for a series whose original language
 *  (and therefore video files) isn't Hebrew — a Hebrew dub doesn't always exist. */
export function findLanguageMp4(files: KmFile[], lang: string = "he"): KmFile | null {
  const langVideos = files.filter((f) => f.language === lang && f.type === "video");
  return langVideos.find((f) => f.mimetype === "video/mp4") ?? null;
}

/** Find the video file in the given language (prefer mp4, then HD), return its URL */
export function extractVideoLink(files: KmFile[], lang: string = "he"): string | null {
  const langVideos = files.filter((f) => f.language === lang && f.type === "video");
  const mp4s = langVideos.filter((f) => f.mimetype === "video/mp4");
  const hd = mp4s.find((f) => f.video_size === "HD");
  const chosen = hd ?? mp4s[0] ?? langVideos[0];
  if (!chosen) return null;
  // Not `${KM_BASE}/cdn/{id}` (the www frontend domain) — that redirect responds with
  // Cross-Origin-Resource-Policy: same-origin, which browsers block when this URL is
  // loaded as a <video> subresource from another origin. The cdn subdomain redirects to
  // the same file without that header.
  return `https://cdn.kabbalahmedia.info/${chosen.id}`;
}

/** Reads just the container metadata (via HTTP range requests, not a full download) to get the
 *  real duration when KM's own catalog value is missing or obviously wrong. Always probes the
 *  mp4 specifically — other formats (e.g. legacy .wmv) aren't guaranteed to even be seekable
 *  the same way, and mp4 is the only one we ever actually play back. */
export async function probeMp4DurationSec(url: string): Promise<number | null> {
  try {
    const { stdout } = await execFileAsync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", url],
      { timeout: 20000 }
    );
    const sec = parseFloat(stdout.trim());
    return Number.isFinite(sec) && sec > 1 ? Math.round(sec) : null;
  } catch {
    return null;
  }
}

/** Resolve the real video duration for a content unit's files in the given language: prefer
 *  KM's catalog value, but treat a missing or bogus (≤1s, a known KM legacy-content bug) value
 *  as absent and fall back to probing the mp4 file itself. */
export async function resolveVideoDurationSec(files: KmFile[], lang: string = "he"): Promise<number | null> {
  const langMp4 = findLanguageMp4(files, lang);
  const langVideo = langMp4 ?? files.find((f) => f.language === lang && f.type === "video");
  const catalogDuration = langVideo?.duration != null && langVideo.duration > 1 ? langVideo.duration : null;
  if (catalogDuration != null) return Math.round(catalogDuration);
  if (langMp4) return probeMp4DurationSec(`https://cdn.kabbalahmedia.info/${langMp4.id}`);
  return null;
}

/** Find the narrator name from a video filename in the given language (e.g. heb_o_norav_... →
 *  "norav") */
export function extractNarrator(files: KmFile[], lang: string = "he"): string | null {
  const langVideo = files.find((f) => f.language === lang && f.type === "video");
  if (!langVideo) return null;
  const parts = langVideo.name.split("_");
  // filename pattern: {lang}_{o|t}_{narrator}_{date}_...
  return parts[2] ?? null;
}

/** Find a docx file ID from the files array — prefer the given language, fallback to any */
export function findDocxFileId(files: KmFile[], lang: string = "he"): string | null {
  const isDocx = (f: KmFile) =>
    f.name?.endsWith(".docx") ||
    f.mimetype?.includes("wordprocessingml") ||
    f.mimetype?.includes("msword");
  return (files.find((f) => isDocx(f) && f.language === lang) ?? files.find(isDocx))?.id ?? null;
}

/** Fetch HTML version of a docx file */
export async function fetchDocHtml(fileId: string): Promise<string> {
  const res = await fetch(`${KM_BASE}/assets/api/doc2html/${fileId}`, {
    next: { revalidate: 86400 },
  });
  if (!res.ok) throw new Error(`doc2html error: ${res.status}`);
  return res.text();
}

// ─── Source (sqdata) search ───────────────────────────────────────────────────

const LANGS = ["he", "ru", "en", "es"] as const;
const sourceCache = new Map<string, KmSourceNode[]>();

async function fetchSourceTree(lang: string): Promise<KmSourceNode[]> {
  if (sourceCache.has(lang)) return sourceCache.get(lang)!;
  const res = await fetch(`${KM_BASE}/backend/sqdata?language=${lang}`, {
    next: { revalidate: 86400 },
  });
  if (!res.ok) return [];
  const data = await res.json();
  const roots: KmSourceNode[] = data.sources ?? [];
  sourceCache.set(lang, roots);
  return roots;
}

function searchTree(
  nodes: KmSourceNode[],
  query: string,
  path: string,
  results: KmSourceResult[],
  seen: Set<string>
) {
  for (const node of nodes) {
    if (seen.has(node.id)) continue;
    const label = node.full_name || node.name;
    const currentPath = path ? `${path} | ${label}` : label;
    if (
      node.name.toLowerCase().includes(query) ||
      (node.full_name ?? "").toLowerCase().includes(query)
    ) {
      results.push({
        id: node.id,
        title: currentPath,
        url: `${KM_BASE}/sources/${node.id}`,
      });
      seen.add(node.id);
    }
    if (node.children?.length) {
      searchTree(node.children, query, currentPath, results, seen);
    }
    if (results.length >= 20) return;
  }
}

function findById(nodes: KmSourceNode[], id: string, path: string): KmSourceResult | null {
  for (const node of nodes) {
    const label = node.full_name || node.name;
    const currentPath = path ? `${path} | ${label}` : label;
    if (node.id === id) return { id: node.id, title: currentPath, url: `${KM_BASE}/sources/${node.id}` };
    if (node.children?.length) {
      const found = findById(node.children, id, currentPath);
      if (found) return found;
    }
  }
  return null;
}

/** Look up a source by ID across all language trees */
export async function lookupSourceById(id: string): Promise<KmSourceResult | null> {
  for (const lang of LANGS) {
    const tree = await fetchSourceTree(lang);
    const found = findById(tree, id, "");
    if (found) return found;
  }
  return null;
}

// ─── Collections ─────────────────────────────────────────────────────────────

export interface KmCollectionUnit {
  id: string;
  content_type: string;
  name_in_collection?: string;
  film_date: string;
  name: string;
  duration: number;
  original_language?: string;
}

export interface KmCollection {
  id: string;
  content_type: string;
  name: string;
  start_date?: string;
  end_date?: string;
  source_id?: string;
  content_units: KmCollectionUnit[];
}

/** Parse a collection UID from a kmedia URL or bare UID */
export function parseCollectionUid(input: string): string | null {
  const trimmed = input.trim();
  // Already a bare UID (no slashes or dots)
  if (/^[A-Za-z0-9_-]{6,12}$/.test(trimmed)) return trimmed;
  // Query param: ?id=xxx or &id=xxx
  const idParam = trimmed.match(/[?&]id=([A-Za-z0-9_-]+)/);
  if (idParam) return idParam[1];
  // Frontend URL: /series/c/qT4tEx12
  const seriesC = trimmed.match(/\/series\/c\/([A-Za-z0-9_-]+)/);
  if (seriesC) return seriesC[1];
  // Path segment: /collections/xxx
  const pathMatch = trimmed.match(/\/collections\/([A-Za-z0-9_-]+)/);
  if (pathMatch) return pathMatch[1];
  return null;
}

/** Fetch a collection with all its content units */
export async function fetchCollection(uid: string): Promise<KmCollection | null> {
  const res = await fetch(
    `${KM_BASE}/backend/collections?page_size=1&id=${uid}&ui_language=he&content_languages=he`,
    { cache: "no-store" }
  );
  if (!res.ok) return null;
  const data = await res.json();
  return data.collections?.[0] ?? null;
}

export async function searchSources(query: string): Promise<KmSourceResult[]> {
  if (!query.trim()) return [];
  const q = query.toLowerCase();
  const trees = await Promise.all(LANGS.map(fetchSourceTree));
  const results: KmSourceResult[] = [];
  const seen = new Set<string>();
  for (const tree of trees) {
    searchTree(tree, q, "", results, seen);
    if (results.length >= 20) break;
  }
  return results.slice(0, 20);
}
