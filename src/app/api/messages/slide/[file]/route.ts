import { NextRequest, NextResponse } from "next/server";
import { readSlide } from "@/lib/message-slides";

export const dynamic = "force-dynamic";

// Open like the lineup's other reads. A file never changes under its name, so browsers may keep it.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ file: string }> }) {
  const slide = await readSlide((await params).file);
  if (!slide) return NextResponse.json({ error: "not found" }, { status: 404 });
  return new NextResponse(new Uint8Array(slide.bytes), {
    headers: {
      "Content-Type": slide.type,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
