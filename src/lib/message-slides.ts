import { randomUUID } from "crypto";
import { mkdir, readFile, writeFile } from "fs/promises";
import path from "path";
import { SLIDE_FILE } from "@/lib/message-rules";

export const MAX_SLIDE_BYTES = 10 * 1024 * 1024;

const TYPES = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" } as const;

/** The pictures live next to the app folder, not in it, so replacing the app's files can't remove them. */
const slidesDir = () => process.env.LINEUP_SLIDES_DIR || path.resolve(process.cwd(), "..", "lineup-slides");

/** The type is read from the file's first bytes, never from its name or from what the browser said. */
export function imageType(b: Uint8Array): keyof typeof TYPES | null {
  const at = (i: number, ...v: number[]) => v.every((x, k) => b[i + k] === x);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "png";
  if (at(0, 0xff, 0xd8, 0xff)) return "jpg";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "webp";
  return null;
}

export async function saveSlide(bytes: Uint8Array): Promise<string | null> {
  const type = imageType(bytes);
  if (!type) return null;
  const file = `${randomUUID()}.${type}`;
  await mkdir(slidesDir(), { recursive: true });
  await writeFile(path.join(slidesDir(), file), bytes, { flag: "wx" });
  return file;
}

export async function readSlide(file: string): Promise<{ bytes: Buffer; type: string } | null> {
  const ext = SLIDE_FILE.exec(file)?.[1] as keyof typeof TYPES | undefined;
  if (!ext) return null;
  try {
    return { bytes: await readFile(path.join(slidesDir(), file)), type: TYPES[ext] };
  } catch {
    return null;
  }
}
