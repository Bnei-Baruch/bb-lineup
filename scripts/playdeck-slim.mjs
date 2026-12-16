// Reduce PlayDeck's full `project|{json}` payload (~45–200 KB) to the slim clip list used by
// the pre-lesson media check (see PdClip in src/lib/media-check.ts).

/** "01:06:05" | "39:27" → seconds (null if unparseable) */
function clockToSec(s) {
  if (!s) return null;
  const parts = String(s).split(":").map(Number);
  if (parts.some((n) => Number.isNaN(n))) return null;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

export function slimProject(project) {
  const clips = [];
  for (const ch of project?.Channel ?? []) {
    for (const b of ch.Block ?? []) {
      for (const c of b.Clip ?? []) {
        // In/out marks set in PlayDeck (seconds into the file). CutOutRelative=true means CutOut is
        // not an absolute position — its exact meaning isn't confirmed, so those marks are ignored.
        const hasMarks = c.CutOut > c.CutIn && c.CutOutRelative !== true;
        const cut = hasMarks ? c.CutOut - c.CutIn : null;
        clips.push({
          channel: ch.ChannelName ?? "",
          block: b.Name ?? "",
          blockId: b.ID ?? 0,
          number: c.Number ?? 0,
          name: c.Name ?? "",
          fileName: c.FileName ?? "",
          durationSec: cut ?? clockToSec(c.DurationString),
          cutIn: hasMarks ? c.CutIn : null,
          cutOut: hasMarks ? c.CutOut : null,
          fileSize: typeof c.FileSize === "number" ? c.FileSize : null,
          canPlay: c.CanPlay !== false,
        });
      }
    }
  }
  return clips;
}
