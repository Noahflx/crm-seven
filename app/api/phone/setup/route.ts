import { NextResponse } from "next/server";
import { phoneStatus, setupPhone } from "@/lib/server/telnyx";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Runs only when you click "Set up calling" in Phone setup.
export async function POST() {
  const result = await setupPhone();
  return NextResponse.json({ ...result, status: await phoneStatus() }, { status: result.ok ? 200 : 502 });
}
