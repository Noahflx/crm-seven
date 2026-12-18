"use client";
import { useEffect, useRef, useState } from "react";
import type { ConnState } from "@/lib/phoneline";
import type { PhoneStatus } from "@/lib/phoneStatus";
import { prettyPhone } from "@/lib/phone";

type Props = {
  open: boolean;
  onClose: () => void;
  practice: boolean;
  status: PhoneStatus | null;
  statusErr: string;
  conn: ConnState;
  connError: string;
  from: string;
  setFrom: (v: string) => void;
  numbers: string[];
  onRecheck: () => Promise<void>;
  onStatus: (s: PhoneStatus) => void;
};

export default function PhoneSetup(p: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [steps, setSteps] = useState<string[]>([]);
  const [err, setErr] = useState("");

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (p.open && !d.open) { d.showModal(); setSteps([]); setErr(""); }
    if (!p.open && d.open) d.close();
  }, [p.open]);

  const s = p.status;
  const has = (code: string) => !!s?.issues.some((i) => i.code === code);
  const text = (code: string) => s?.issues.find((i) => i.code === code)?.text ?? "";
  const fixable = !!s?.issues.some((i) => i.fixable);

  const runSetup = async () => {
    setBusy(true); setErr(""); setSteps([]);
    try {
      const r = await fetch("/api/phone/setup", { method: "POST" });
      const j = await r.json();
      setSteps(j.steps || []);
      if (!j.ok) setErr(j.error || "Setup didn't finish.");
      if (j.status) p.onStatus(j.status);
    } catch (e: any) {
      setErr(String(e?.message || e));
    } finally {
      setBusy(false);
    }
  };

  const recheck = async () => { setBusy(true); await p.onRecheck(); setBusy(false); };

  const rows: { ok: boolean; title: string; body: string }[] = p.practice ? [
    { ok: true, title: "Practice phone", body: "Calls are simulated. Numbers ending in 1, 4 or 7 answer; 2, 5, 8 ring out; 3 is busy; 6 is a machine; 9 is out of service; 0 answers slowly." },
  ] : !s ? [] : [
    {
      ok: s.configured && !has("bad_key"),
      title: "Telnyx account",
      body: !s.configured ? text("no_key") : has("bad_key") ? text("bad_key") : "Connected with the API key on this deployment.",
    },
    {
      ok: !has("balance"),
      title: "Balance",
      body: has("balance") ? text("balance") : s.balance != null ? `${money(s.balance, s.currency)} available.` : "Couldn't read the balance.",
    },
    {
      ok: s.dailyLimit != null,
      title: "Daily call limit",
      body: s.dailyLimit != null ? `${money(s.dailyLimit, s.currency)} per day on the outbound profile. This is separate from your account balance.` : "Couldn't confirm an enabled daily spend limit. Check Outbound Voice Profiles in Telnyx before a long session.",
    },
    {
      ok: !!s.callbacks?.ready,
      title: "People calling you back",
      body: s.callbacks?.ready ? "Your numbers use the browser connection. Incoming call handling still needs setup before callbacks can ring here." : "Your numbers aren't all routed to this browser connection yet. Outbound calling still works; incoming callbacks need routing in Telnyx.",
    },
    {
      ok: !has("no_numbers"),
      title: "Number to call from",
      body: has("no_numbers") ? text("no_numbers")
        : `${p.numbers.map(prettyPhone).join(", ")}.${p.numbers.length > 1 ? " Call 3 at once uses a different one on each line." : ""}`,
    },
    {
      ok: !has("no_connection") && !has("no_outbound") && !has("no_credential"),
      title: "Browser calling",
      body: [text("no_connection"), text("no_outbound"), text("no_credential")].filter(Boolean).join(" ") ||
        `Connection "${s.connection?.name}" with credential "${s.credential?.name}".`,
    },
    {
      ok: p.conn === "ready",
      title: "This browser",
      body: p.conn === "ready" ? "Registered with Telnyx — ready to dial." : p.conn === "connecting" ? "Connecting…" : p.conn === "error" ? (/authentication|login/i.test(p.connError) ? "Telnyx refused the browser login. That usually means the account is suspended (often an unpaid balance) or the credential was disabled. Fix the items above, then click Check again." : `Couldn't connect: ${p.connError}`) : "Not connected yet.",
    },
  ];

  return (
    <dialog ref={ref} className="dialog" onClose={p.onClose}>
      <div className="dialog__head">
        <h2>Phone setup</h2>
        <button className="btn btn--quiet btn--sm" onClick={p.onClose}>Close</button>
      </div>
      <div className="dialog__body">
        {p.statusErr && <p className="note-line note-line--bad">Couldn't check the phone: {p.statusErr}</p>}
        {!p.practice && !s && !p.statusErr && <p className="muted">Checking Telnyx…</p>}
        <ul className="checks">
          {rows.map((r) => (
            <li key={r.title}>
              <span className={`mark ${r.ok ? "mark--ok" : "mark--bad"}`}>{r.ok ? "✓" : "!"}</span>
              <span><b>{r.title}.</b> {r.body}</span>
            </li>
          ))}
        </ul>

        {!p.practice && p.numbers.length > 0 && (
          <div className="row" style={{ marginBottom: 16 }}>
            <label className="small" htmlFor="caller-id">Caller ID</label>
            <select id="caller-id" className="select mono" value={p.from} onChange={(e) => p.setFrom(e.target.value)}>
              {p.numbers.map((n) => <option key={n} value={n}>{prettyPhone(n)}</option>)}
            </select>
          </div>
        )}

        {steps.length > 0 && <ul className="small" style={{ margin: "0 0 12px", paddingLeft: 18 }}>{steps.map((x) => <li key={x}>{x}</li>)}</ul>}
        {err && <p className="note-line note-line--bad">{err}</p>}

        <div className="row">
          {!p.practice && fixable && <button className="btn btn--primary" onClick={runSetup} disabled={busy}>{busy ? "Working…" : "Set up calling"}</button>}
          {!p.practice && <button className="btn" onClick={recheck} disabled={busy}>Check again</button>}
          {p.practice
            ? <a className="btn btn--quiet" href="/">Back to real dialing</a>
            : <a className="btn btn--quiet" href="/?practice=1">Try practice mode</a>}
        </div>
        {!p.practice && (
          <p className="small" style={{ marginTop: 16, marginBottom: 0 }}>
            Calling from a different Telnyx account? In your host's environment variables (Vercel: Project → Settings → Environment Variables), set <b>TELNYX_API_KEY</b> to that account's key, redeploy, then click Set up calling here.
          </p>
        )}
      </div>
    </dialog>
  );
}

const money = (n: number, cur: string) => new Intl.NumberFormat("en-US", { style: "currency", currency: cur || "USD" }).format(n);
