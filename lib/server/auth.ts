// Shared-password auth via an HMAC-signed cookie. Uses Web Crypto so it works
// in both the edge middleware and node route handlers.

export const COOKIE = "fv_session";
const MAX_AGE_DAYS = 7;
const enc = new TextEncoder();

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// In production (or on Vercel) a missing AUTH_SECRET fails closed (nobody can sign in)
// instead of falling back to a guessable key. `npm run dev` uses a throwaway dev key.
const secret = () =>
  process.env.AUTH_SECRET ||
  (process.env.VERCEL || process.env.NODE_ENV === "production" ? "" : "dev-secret");

async function hmac(payload: string): Promise<string> {
  if (!secret()) throw new Error("AUTH_SECRET is not set");
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(secret()),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(payload)));
}

function timingEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export async function makeToken(): Promise<string> {
  const payload = b64url(enc.encode(JSON.stringify({ iat: Date.now() })));
  return `${payload}.${await hmac(payload)}`;
}

export async function verifyToken(token: string | undefined): Promise<boolean> {
  if (!token) return false;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return false;
  let expected: string;
  try { expected = await hmac(payload); } catch { return false; }
  if (!timingEqual(sig, expected)) return false;
  try {
    const json = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    return Date.now() - (json.iat || 0) < MAX_AGE_DAYS * 86400000;
  } catch {
    return false;
  }
}

export function passwordOk(submitted: string): boolean {
  const real = process.env.APP_PASSWORD || "";
  return Boolean(real) && timingEqual(submitted || "", real);
}

export const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: MAX_AGE_DAYS * 86400,
};
