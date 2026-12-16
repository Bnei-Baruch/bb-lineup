import { NextResponse } from "next/server";
import { allTags } from "@/lib/km-tags";

export const dynamic = "force-dynamic";

/** The KabbalaMedia tag catalogue: the only tags lessons can carry. */
export async function GET() {
  const tags = await allTags();
  if (tags.length === 0) return NextResponse.json({ error: "לא ניתן לטעון תגיות מ-KabbalaMedia" }, { status: 502 });
  return NextResponse.json({ tags });
}
