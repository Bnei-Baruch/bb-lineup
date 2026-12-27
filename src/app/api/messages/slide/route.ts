import { NextRequest, NextResponse } from "next/server";
import { MAX_SLIDE_BYTES, saveSlide } from "@/lib/message-slides";
import { requireMessageEditor } from "@/lib/server-auth";

const TOO_BIG = "התמונה גדולה מדי, עד 10MB";

// multipart/form-data with one `file`; answers { file } to save on the message.
export async function POST(req: NextRequest) {
  const who = await requireMessageEditor(req);
  if (who instanceof NextResponse) return who;
  if (Number(req.headers.get("content-length") ?? 0) > MAX_SLIDE_BYTES + 10_000) return NextResponse.json({ error: TOO_BIG }, { status: 413 });
  const form = await req.formData().catch(() => null);
  const upload = form?.get("file");
  if (!upload || typeof upload === "string") return NextResponse.json({ error: "לא התקבלה תמונה" }, { status: 400 });
  if (upload.size > MAX_SLIDE_BYTES) return NextResponse.json({ error: TOO_BIG }, { status: 413 });
  const file = await saveSlide(new Uint8Array(await upload.arrayBuffer()));
  if (!file) return NextResponse.json({ error: "אפשר להעלות רק תמונה מסוג PNG, JPG או WebP" }, { status: 400 });
  return NextResponse.json({ file }, { status: 201 });
}
