import { NextResponse } from "next/server";
import { phoneStatus } from "@/lib/server/telnyx";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(await phoneStatus(), { headers: { "Cache-Control": "no-store" } });
}
