import { NextRequest, NextResponse } from "next/server";
import { ReviewInputError, ReviewStaleError, writeMark } from "@/lib/review";

// Body: { dayId, kind: "content"|"censorship"|"technical", part?, action?: "toggle"|"set", status?, checked?, note?, markedBy }
// Role checks are enforced in the UI (the API only has the shared x-api-token, see src/middleware.ts).
export async function PUT(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "invalid body" }, { status: 400 });
  try {
    const mark = await writeMark({
      dayId: String(body.dayId ?? ""),
      kind: body.kind,
      part: typeof body.part === "number" ? body.part : undefined,
      action: body.action === "toggle" ? "toggle" : "set",
      status: body.status ?? null,
      checked: typeof body.checked === "boolean" ? body.checked : null,
      note: typeof body.note === "string" ? body.note : null,
      markedBy: String(body.markedBy ?? ""),
      seenChangeIds: Array.isArray(body.seenChangeIds) ? body.seenChangeIds.map(String) : [],
    });
    return NextResponse.json({ mark });
  } catch (e) {
    if (e instanceof ReviewStaleError) return NextResponse.json({ error: e.message, stale: true }, { status: 409 });
    if (e instanceof ReviewInputError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
