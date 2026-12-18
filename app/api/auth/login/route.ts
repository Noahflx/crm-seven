import { NextRequest, NextResponse } from "next/server";
import { COOKIE, cookieOptions, makeToken, passwordOk } from "@/lib/server/auth";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({} as Record<string, unknown>));
  if (!passwordOk(String(body.password ?? ""))) {
    await new Promise((r) => setTimeout(r, 400)); // blunt guessing
    return NextResponse.json({ error: "That password didn't work." }, { status: 401 });
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE, await makeToken(), cookieOptions);
  return res;
}
