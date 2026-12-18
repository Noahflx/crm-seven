import { NextResponse } from "next/server";
import { mintToken } from "@/lib/server/telnyx";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Short-lived WebRTC login token for the browser phone. The API key never leaves the server.
export async function POST() {
  const r = await mintToken();
  return NextResponse.json(r, { status: "token" in r ? 200 : 502, headers: { "Cache-Control": "no-store" } });
}
