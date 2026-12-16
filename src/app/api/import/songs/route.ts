import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { applySongSheet, parseSongSheet, sheetCsvUrl } from "@/lib/songs-sheet";

export const dynamic = "force-dynamic";

/** POST { url } — a Google Sheets playlist link (viewable by link). Fills the lineups' song slots. */
export async function POST(req: NextRequest) {
  const { url } = (await req.json().catch(() => ({}))) as { url?: string };
  const csvUrl = url ? sheetCsvUrl(url) : null;
  if (!csvUrl) return NextResponse.json({ error: "קישור Google Sheets לא תקין" }, { status: 400 });
  const res = await fetch(csvUrl, { signal: AbortSignal.timeout(20000), cache: "no-store" });
  const text = await res.text();
  if (!res.ok || text.trimStart().startsWith("<")) return NextResponse.json({ error: "לא ניתן לקרוא את הגיליון (יש לשתף אותו לצפייה בקישור)" }, { status: 502 });
  try {
    return NextResponse.json(await applySongSheet(prisma, parseSongSheet(text)));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "שגיאה" }, { status: 422 });
  }
}
