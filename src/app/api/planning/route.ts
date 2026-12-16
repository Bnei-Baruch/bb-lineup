import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { buildPlan } from "@/lib/planning";
import { isValidDay } from "@/lib/dates";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const from = req.nextUrl.searchParams.get("from");
  const to = req.nextUrl.searchParams.get("to");
  if (!isValidDay(from) || !isValidDay(to)) {
    return NextResponse.json({ error: "from and to (YYYY-MM-DD) required" }, { status: 400 });
  }
  return NextResponse.json(await buildPlan(prisma, new Date(from + "T00:00:00.000Z"), new Date(to + "T00:00:00.000Z")));
}
