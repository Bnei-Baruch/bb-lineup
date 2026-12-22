import { NextRequest, NextResponse } from "next/server";
import { ReviewInputError, syncDayReviewSafe, writeHostNames } from "@/lib/review";

// Body: { dayId, names, part? }  — saved on that part's (default 2) host slots (groupLeader) so the lineup itself shows them.
export async function PUT(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body?.dayId || typeof body.names !== "string") return NextResponse.json({ error: "dayId and names required" }, { status: 400 });
  try {
    const updated = await writeHostNames(String(body.dayId), body.names, typeof body.part === "number" ? body.part : undefined);
    await syncDayReviewSafe(String(body.dayId));
    return NextResponse.json({ updated });
  } catch (e) {
    if (e instanceof ReviewInputError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
