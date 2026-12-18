// Telnyx over plain REST. The API key stays on the server; the browser only
// ever receives a short-lived WebRTC login token for one telephony credential.
//
// Env (Vercel → Project → Settings → Environment Variables):
//   TELNYX_API_KEY                 required — the Telnyx account to call from
//   TELNYX_TELEPHONY_CREDENTIAL_ID optional — use this credential; otherwise the
//                                  app finds (or "Set up calling" creates) one
//                                  named "dialer-web"

import type { PhoneIssue, PhoneStatus } from "../phoneStatus";

const API = "https://api.telnyx.com/v2";
const CRED_NAME = "dialer-web";

type Json = Record<string, any>;
type Res = { ok: boolean; status: number; data: any; text: string };

const key = () => (process.env.TELNYX_API_KEY || "").trim();

async function tx(path: string, init: { method?: string; body?: Json; accept?: string } = {}): Promise<Res> {
  const r = await fetch(`${API}${path}`, {
    method: init.method || "GET",
    headers: {
      Authorization: `Bearer ${key()}`,
      Accept: init.accept || "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });
  const text = await r.text();
  let data: any = null;
  try { data = JSON.parse(text); } catch { /* token endpoint returns plain text */ }
  return { ok: r.ok, status: r.status, data, text };
}

const errText = (r: Res) => {
  const e = r.data?.errors?.[0];
  return e ? `${e.title || "Error"}${e.detail ? ` — ${e.detail}` : ""}` : `HTTP ${r.status}`;
};

const connIdOf = (cred: Json | null) => String(cred?.resource_id || "").replace(/^connection:/, "");

async function findCredential(): Promise<Json | null> {
  const envId = (process.env.TELNYX_TELEPHONY_CREDENTIAL_ID || "").trim();
  if (envId) {
    const r = await tx(`/telephony_credentials/${encodeURIComponent(envId)}`);
    const c = r.data?.data;
    if (r.ok && c && !c.expired && c.status !== "inactive") return c;
  }
  const r = await tx(`/telephony_credentials?filter[name]=${CRED_NAME}&page[size]=20`);
  const list: Json[] = r.ok ? r.data?.data ?? [] : [];
  return list.find((c) => c.name === CRED_NAME && !c.expired) ?? null;
}

async function listConnections(): Promise<Json[]> {
  const r = await tx(`/credential_connections?page[size]=50`);
  return r.ok ? r.data?.data ?? [] : [];
}

export async function phoneStatus(): Promise<PhoneStatus> {
  const s: PhoneStatus = {
    configured: Boolean(key()), balance: null, currency: "USD", numbers: [], connection: null, credential: null,
    issues: [], canConnect: false,
  };
  const issue = (code: PhoneIssue["code"], text: string, fixable = false) => s.issues.push({ code, text, fixable });
  if (!s.configured) {
    issue("no_key", "No Telnyx API key on this deployment. Add TELNYX_API_KEY to your environment (.env.local locally, or your host's environment variables), then restart or redeploy.");
    return s;
  }
  try {
    const [bal, nums, cred, conns] = await Promise.all([
      tx("/balance"),
      tx("/phone_numbers?page[size]=250"),
      findCredential(),
      listConnections(),
    ]);
    if (bal.status === 401 || bal.status === 403) {
      issue("bad_key", "Telnyx rejected the API key. Check TELNYX_API_KEY in Vercel.");
      return s;
    }
    if (bal.ok) {
      const b = bal.data?.data ?? {};
      s.balance = Number(b.balance);
      s.currency = b.currency || "USD";
      const available = b.available_credit != null ? Number(b.available_credit) : s.balance;
      if (Number.isFinite(available) && available <= 0) {
        issue("balance", `Telnyx balance is ${fmtMoney(s.balance, s.currency)}. Add funds in the Telnyx portal (Billing) — calls won't connect until it's positive.`);
      }
    }
    s.numbers = (nums.ok ? nums.data?.data ?? [] : []).map((n: Json) => ({ e164: String(n.phone_number), status: String(n.status || "") }));
    if (!s.numbers.some((n) => n.status === "active")) {
      issue("no_numbers", "This Telnyx account has no active phone number to call from. Buy or port one in the Telnyx portal (Numbers); it shows up here automatically.");
    }
    const connId = connIdOf(cred);
    const conn = (connId && conns.find((c) => String(c.id) === connId)) || conns.find((c) => c.active) || conns[0] || null;
    if (conn) {
      s.connection = { id: String(conn.id), name: String(conn.connection_name || "SIP connection"), outbound: Boolean(conn.outbound?.outbound_voice_profile_id) };
      if (!s.connection.outbound) issue("no_outbound", `The browser-calling connection "${s.connection.name}" has no outbound voice profile, so calls out to phone numbers would be refused.`, true);
      const active: Json[] = (nums.ok ? nums.data?.data ?? [] : []).filter((n: Json) => n.status === "active");
      const routed = active.filter((n) => String(n.connection_id) === String(conn.id)).length;
      s.callbacks = { ready: active.length > 0 && routed === active.length, routed, total: active.length };
      const ovpId = conn.outbound?.outbound_voice_profile_id;
      if (ovpId) {
        const profile = await tx(`/outbound_voice_profiles/${encodeURIComponent(ovpId)}`);
        const p = profile.data?.data;
        s.dailyLimit = profile.ok && p?.daily_spend_limit_enabled && Number.isFinite(Number(p.daily_spend_limit)) ? Number(p.daily_spend_limit) : null;
      }
    } else {
      issue("no_connection", "No browser-calling (credential) connection on this Telnyx account yet.", true);
    }
    if (cred) s.credential = { id: String(cred.id), name: String(cred.name || cred.id) };
    else issue("no_credential", "No browser-calling credential yet.", true);
    s.canConnect = Boolean(cred);
  } catch (e: any) {
    issue("error", `Couldn't reach Telnyx: ${e?.message || e}`);
  }
  return s;
}

const fmtMoney = (n: number, cur: string) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: cur || "USD" }).format(n);

// "Set up calling": make the account able to place calls from the browser.
// Only touches what's missing, and reports each step it took.
export async function setupPhone(): Promise<{ ok: boolean; steps: string[]; error?: string }> {
  const steps: string[] = [];
  if (!key()) return { ok: false, steps, error: "TELNYX_API_KEY is not set on this deployment." };

  let cred = await findCredential();
  const conns = await listConnections();
  let conn: Json | null = (cred && conns.find((c) => String(c.id) === connIdOf(cred))) || conns.find((c) => c.active) || conns[0] || null;

  if (!conn) {
    const rand = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
    const r = await tx("/credential_connections", {
      method: "POST",
      body: { connection_name: "Dialer (browser)", user_name: `dialer${rand().slice(0, 10)}`, password: rand(), active: true },
    });
    if (!r.ok) return { ok: false, steps, error: `Couldn't create a browser-calling connection: ${errText(r)}` };
    conn = r.data?.data;
    steps.push(`Created connection "${conn?.connection_name}".`);
  }

  if (!conn?.outbound?.outbound_voice_profile_id) {
    const ovps = await tx("/outbound_voice_profiles?page[size]=50");
    let ovp: Json | null = (ovps.ok ? ovps.data?.data ?? [] : []).find((p: Json) => p.enabled !== false) ?? null;
    if (!ovp) {
      const r = await tx("/outbound_voice_profiles", {
        method: "POST",
        body: { name: "Dialer outbound", traffic_type: "conversational", service_plan: "global", whitelisted_destinations: ["US", "CA"] },
      });
      if (!r.ok) return { ok: false, steps, error: `Couldn't create an outbound voice profile: ${errText(r)}` };
      ovp = r.data?.data;
      steps.push(`Created outbound voice profile "${ovp?.name}" (US + Canada).`);
    }
    const r = await tx(`/credential_connections/${conn!.id}`, {
      method: "PATCH",
      body: { outbound: { outbound_voice_profile_id: ovp!.id } },
    });
    if (!r.ok) return { ok: false, steps, error: `Couldn't attach the outbound voice profile: ${errText(r)}` };
    steps.push(`Attached outbound profile "${ovp!.name}" to "${conn!.connection_name}".`);
  }

  if (!cred) {
    const r = await tx("/telephony_credentials", { method: "POST", body: { connection_id: conn!.id, name: CRED_NAME } });
    if (!r.ok) return { ok: false, steps, error: `Couldn't create the browser credential: ${errText(r)}` };
    cred = r.data?.data;
    steps.push(`Created browser credential "${CRED_NAME}".`);
  }

  if (!steps.length) steps.push("Nothing to change — browser calling was already set up.");
  return { ok: true, steps };
}

export async function mintToken(): Promise<{ token: string } | { error: string }> {
  if (!key()) return { error: "TELNYX_API_KEY is not set on this deployment." };
  const cred = await findCredential();
  if (!cred) return { error: "No browser-calling credential yet — open Phone setup and click Set up calling." };
  const r = await tx(`/telephony_credentials/${cred.id}/token`, { method: "POST", accept: "text/plain" });
  if (!r.ok) return { error: `Telnyx wouldn't issue a login token: ${errText(r)}` };
  const token = r.text.trim();
  return token ? { token } : { error: "Telnyx returned an empty token." };
}
