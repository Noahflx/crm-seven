"use client";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { assignCallerIds } from "@/lib/callerid";
import { DialContinuation } from "@/lib/autodial";
import { prettyPhone } from "@/lib/phone";
import { DEFAULT_FILTERS, filteredQueue, isFiltered, matchesLead, validTimeZone, type LeadFilters } from "@/lib/leadFilters";
import { PhoneEngine, failText, type GroupEvent } from "@/lib/phoneline";
import type { PhoneStatus } from "@/lib/phoneStatus";
import { blankLead, dayStats, followUpGroups, queueOf, requeued, withCall, withLineResult, withOutcome } from "@/lib/queue";
import { normalizeSettings, type Settings } from "@/lib/settings";
import { sampleLeads } from "@/lib/sample";
import type { DialMode, Lead, OutcomeKey } from "@/lib/types";
import CallView from "./CallView";
import FollowUpsView from "./FollowUpsView";
import LeadDrawer from "./LeadDrawer";
import LeadsView from "./LeadsView";
import LeadControls from "./LeadControls";
import PhoneSetup from "./PhoneSetup";
import PipelineView from "./PipelineView";
import SettingsModal from "./SettingsModal";
import { useLeads } from "./useLeads";

type Tab = "call" | "followups" | "leads" | "pipeline";

const PRACTICE_STATUS: PhoneStatus = {
  configured: true, balance: null, currency: "USD", numbers: ["+12025550100", "+12025550111", "+12025550122"].map((e164) => ({ e164, status: "active" })),
  connection: { id: "practice", name: "Practice", outbound: true }, credential: { id: "practice", name: "practice" },
  issues: [], canConnect: true,
};

function useStored<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(initial);
  useEffect(() => {
    try { const raw = localStorage.getItem(key); if (raw != null) setV(JSON.parse(raw)); } catch { /* keep default */ }
  }, [key]);
  const set = useCallback((next: T) => { setV(next); try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* private mode */ } }, [key]);
  return [v, set];
}

// Settings are read synchronously (the app only renders client-side) so leads
// are upgraded against the real settings on first load.
function useSettings(key: string): [Settings, (s: Settings) => void] {
  const [v, setV] = useState<Settings>(() => {
    try { return normalizeSettings(JSON.parse(localStorage.getItem(key) ?? "null")); } catch { return normalizeSettings(null); }
  });
  const set = useCallback((next: Settings) => { setV(next); try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* private mode */ } }, [key]);
  return [v, set];
}

function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

export default function App() {
  const [practice, setPractice] = useState<boolean | null>(null);
  const [tab, setTabLock] = useState<"pending" | "mine" | "taken">("pending");
  useEffect(() => { setPractice(new URLSearchParams(window.location.search).get("practice") === "1"); }, []);

  // One dialer tab at a time: two tabs would register the same phone line and
  // overwrite each other's saved leads.
  useEffect(() => {
    if (practice === null) return;
    if (!navigator.locks) { setTabLock("mine"); return; }
    let release: (() => void) | undefined;
    void navigator.locks.request(`dialer-tab-${practice ? "practice" : "real"}`, { ifAvailable: true }, (lock) => {
      if (!lock) { setTabLock("taken"); return; }
      setTabLock("mine");
      return new Promise<void>((resolve) => { release = resolve; });
    });
    return () => release?.();
  }, [practice]);

  if (practice === null || tab === "pending") return null;
  if (tab === "taken") {
    return (
      <main className="login">
        <div style={{ maxWidth: 420, textAlign: "center" }}>
          <h1 style={{ justifyContent: "center" }}><span className="brand__mark" aria-hidden><i /><i /><i /></span>Already open in another tab</h1>
          <p>Use that tab, or close it and reload this one. Two tabs would fight over the phone line and your lead list.</p>
          <button className="btn" onClick={() => window.location.reload()}>Reload</button>
        </div>
      </main>
    );
  }
  return <Dialer practice={practice} />;
}

function Dialer({ practice }: { practice: boolean }) {
  const [settings, setSettings] = useSettings(practice ? "crm.practice.settings.v1" : "crm.settings.v1");
  const manual = settings.callingMode === "manual";
  const db = useLeads(practice ? "dialer-practice" : "dialer", settings);
  const [tab, setTab] = useState<Tab>("call");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [drawer, setDrawer] = useState<{ id: string } | { draft: Lead } | null>(null);
  const [status, setStatus] = useState<PhoneStatus | null>(practice ? PRACTICE_STATUS : null);
  const [statusErr, setStatusErr] = useState("");
  const [setupOpen, setSetupOpen] = useState(false);
  const [from, setFrom] = useStored<string>(practice ? "dialer.practice.from" : "dialer.from", "");
  const [storedFilters, setFilters] = useStored<LeadFilters>(practice ? "dialer.practice.filters.v1" : "dialer.filters.v1", DEFAULT_FILTERS);
  const filters = useMemo(() => ({ ...DEFAULT_FILTERS, ...storedFilters }), [storedFilters]);
  const [savedClockZone, setClockZone] = useStored<string>(practice ? "dialer.practice.clock.v1" : "dialer.clock.v1", "");
  const clockZone = validTimeZone(savedClockZone) || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [keepDialing, storeKeepDialing] = useState(false); // every session starts under operator control
  const [continuation] = useState(() => new DialContinuation());
  const countdown = useSyncExternalStore(continuation.subscribe, continuation.getSnapshot, continuation.getSnapshot);
  const setKeepDialing = (v: boolean) => { storeKeepDialing(v); if (!v) continuation.cancel(); };
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [awaiting, setAwaiting] = useState<string | null>(null); // call ended on this lead, outcome not logged yet
  const [notice, setNotice] = useState<{ text: string; tone: "ok" | "bad" | "plain" } | null>(null);
  const logged = useRef<string | null>(null); // lead whose outcome was logged during the current dial
  const now = useNow(15_000);

  const engineRef = useRef<PhoneEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new PhoneEngine({
      simulate: practice,
      getToken: async () => {
        const r = await fetch("/api/phone/token", { method: "POST" });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.token) throw new Error(j.error || `Token request failed (HTTP ${r.status})`);
        return j.token as string;
      },
    });
  }
  const engine = engineRef.current;
  const phone = useSyncExternalStore(engine.subscribe, engine.getSnapshot, engine.getSnapshot);

  // practice mode starts with sample leads
  useEffect(() => {
    if (practice && db.loaded && db.leads.length === 0) db.add(sampleLeads(Date.now(), settings));
  }, [practice, db.loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  const refreshStatus = useCallback(async () => {
    if (practice) { void engine.connect(); return; }
    if (manual) return; // calling from your own phone: no phone account to check
    setStatusErr("");
    try {
      const r = await fetch("/api/phone/status", { cache: "no-store" });
      if (r.status === 401) { window.location.href = "/login"; return; }
      const s = (await r.json()) as PhoneStatus;
      setStatus(s);
      if (s.canConnect && (engine.getSnapshot().conn === "off" || engine.getSnapshot().conn === "error")) void engine.connect();
    } catch (e: any) {
      setStatusErr(String(e?.message || e));
    }
  }, [practice, engine, manual]);

  useEffect(() => { void refreshStatus(); return () => engine.disconnect(); }, [refreshStatus, engine]);

  useEffect(() => {
    const pause = () => { continuation.cancel(); storeKeepDialing(false); };
    const visibility = () => { if (document.hidden) pause(); };
    window.addEventListener("offline", pause);
    document.addEventListener("visibilitychange", visibility);
    const warn = (e: BeforeUnloadEvent) => {
      if (engine.getSnapshot().busy || engine.getSnapshot().starting) { e.preventDefault(); }
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      continuation.cancel();
      window.removeEventListener("offline", pause);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("beforeunload", warn);
    };
  }, [continuation, engine]);

  // Account balance and routing can change while the dialer stays open.
  useEffect(() => {
    if (practice || manual) return;
    const refresh = () => { if (!document.hidden && !engine.getSnapshot().busy && !engine.getSnapshot().starting) void refreshStatus(); };
    const timer = setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    return () => { clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [practice, manual, engine, refreshStatus]);

  // default caller ID = first active number
  const activeNumbers = useMemo(() => (status?.numbers ?? []).filter((n) => n.status === "active").map((n) => n.e164), [status]);
  useEffect(() => {
    if (activeNumbers.length && !activeNumbers.includes(from)) setFrom(activeNumbers[0]);
  }, [activeNumbers]); // eslint-disable-line react-hooks/exhaustive-deps

  const issues = status?.issues ?? [];
  const phoneReady = phone.conn === "ready" && issues.length === 0 && !db.saveError && (practice || !!from);

  // ---- queue + current lead ----
  const visibleLeads = useMemo(() => db.leads.filter((l) => matchesLead(l, filters)), [db.leads, filters]);
  const queue = useMemo(() => filteredQueue(queueOf(db.leads, now), filters, now), [db.leads, now, filters]);
  const ringing = useMemo(() => new Set(phone.lines.filter((l) => l.phase !== "ended").map((l) => l.leadId)), [phone.lines]);
  const pinned = currentId ? db.get(currentId) : undefined;
  const current: Lead | undefined = pinned ?? queue.find((l) => !ringing.has(l.id));
  const ringingThree = phone.busy && phone.mode === "triple" && !phone.winnerKey;
  const upNext = useMemo(
    () => queue.filter((l) => !ringing.has(l.id) && (ringingThree || l.id !== current?.id)).slice(0, 4),
    [queue, current, ringing, ringingThree],
  );
  const stats = useMemo(() => dayStats(db.leads, now, settings, clockZone), [db.leads, now, settings, clockZone]);
  const fuGroups = useMemo(() => followUpGroups(visibleLeads, now, clockZone), [visibleLeads, now, clockZone]);
  const dueCount = fuGroups.overdue.length + fuGroups.today.length;

  // Optional desktop notification when a follow-up comes due while the app is open.
  const notified = useRef<Set<string>>(new Set());
  const notifyPrimed = useRef(false);
  useEffect(() => {
    if (!db.loaded) return;
    const due = fuGroups.overdue;
    if (!notifyPrimed.current) { notifyPrimed.current = true; for (const r of due) notified.current.add(r.f.id); return; } // don't spam old ones on open
    if (!settings.notifications || typeof Notification === "undefined" || Notification.permission !== "granted") return;
    for (const r of due) {
      if (notified.current.has(r.f.id)) continue;
      notified.current.add(r.f.id);
      try {
        const n = new Notification(`Follow-up due: ${r.lead.business || r.lead.owner || "lead"}`, { body: r.f.note || `${r.f.kind[0].toUpperCase()}${r.f.kind.slice(1)} now`, tag: r.f.id });
        n.onclick = () => { window.focus(); setDrawer({ id: r.lead.id }); };
      } catch { /* some browsers only allow notifications from a service worker */ }
    }
  }, [fuGroups, settings.notifications, db.loaded]);

  // ---- dialing ----
  const latest = useRef({ queue, current, keepDialing, from, phoneReady, ringing, activeNumbers, awaiting, tab, settings, clockZone });
  latest.current = { queue, current, keepDialing, from, phoneReady, ringing, activeNumbers, awaiting, tab, settings, clockZone };

  const dial = useCallback(async (mode: DialMode) => {
    if (engine.getSnapshot().busy || engine.getSnapshot().starting) return;
    continuation.cancel();
    const L = latest.current;
    if (mode === "manual") {
      // Your own phone places the call; we just log the attempt and wait for the outcome.
      if (!L.current?.e164) return;
      const lead = L.current;
      db.mutate([lead.id], (l) => withCall(l, Date.now(), "manual", "manual"));
      setCurrentId(lead.id);
      setAwaiting(lead.id);
      logged.current = null;
      setNotice({ text: "Calling from your phone. Log how it went when you're done.", tone: "plain" });
      window.location.href = `tel:${lead.e164}`;
      return;
    }
    if (!L.phoneReady) { setSetupOpen(true); return; }
    let targets: Lead[];
    if (mode === "single") {
      if (!L.current) return;
      targets = [L.current];
      setCurrentId(L.current.id);
    } else {
      if (L.awaiting) { setNotice({ text: "Log the last call's outcome before starting another batch.", tone: "plain" }); return; }
      targets = L.queue.filter((l) => !L.ringing.has(l.id)).slice(0, Math.min(3, L.activeNumbers.length));
      setCurrentId(null);
    }
    if (!targets.length) { setNotice({ text: "The queue is empty. Import leads or bring a group back from Leads.", tone: "plain" }); return; }
    setAwaiting(null);
    setNotice(null);
    logged.current = null;
    // 3 at once: each line calls from a different one of our numbers
    const callerIds = assignCallerIds(targets, L.activeNumbers, L.from);
    const err = await engine.dial(targets.map((l) => ({ leadId: l.id, to: l.e164, from: callerIds.get(l.id) ?? L.from })), mode);
    if (err) setNotice({ text: err, tone: "bad" });
  }, [engine, continuation, db]);

  // ---- what the phone reports back ----
  const onGroup = useRef<(e: GroupEvent) => void>(() => {});
  onGroup.current = (e: GroupEvent) => {
    const t = Date.now();
    if (e.type === "connected") {
      continuation.cancel();
      setCurrentId(e.winner.leadId);
      setNotice(null);
      return;
    }
    if (e.type === "line-ended") {
      const l = e.line;
      db.mutate([l.leadId], (lead) => withLineResult(lead, l, e.mode, t, latest.current.settings, logged.current === l.leadId, latest.current.clockZone));
      return;
    }
    // finished
    if (e.winner) {
      if (logged.current === e.winner.leadId) { setCurrentId(null); setAwaiting(null); setNotice(null); }
      else setAwaiting(e.winner.leadId);
      return;
    }
    if (e.mode === "triple") {
      const failed = e.lines.find((l) => l.result === "failed");
      if (failed) {
        setKeepDialing(false);
        setNotice({ text: `${failText(failed.detail)}. Automatic dialing paused; failed leads remain queued. Open Phone setup to check the account.`, tone: "bad" });
        return;
      }
      if (engine.wasStopped() || e.lines.some((l) => l.result === "canceled")) {
        setNotice({ text: "Stopped. Unanswered lines are back in the queue.", tone: "plain" });
        return;
      }
      const missed = e.lines.length;
      setNotice({ text: `No one picked up on ${missed === 1 ? "that line" : `those ${missed} lines`} — logged as No answer.`, tone: "plain" });
      if (latest.current.keepDialing) continuation.schedule(
        () => latest.current.keepDialing && latest.current.phoneReady && latest.current.tab === "call" && !document.hidden && navigator.onLine !== false && !latest.current.awaiting && !engine.getSnapshot().busy && !engine.getSnapshot().starting && latest.current.queue.length > 0,
        () => { void dial("triple"); },
      );
      return;
    }
    const line = e.lines[0];
    if (line?.result === "canceled" && logged.current !== line.leadId) {
      setAwaiting(null); setCurrentId(null);
      setNotice({ text: "Stopped. The lead is still in the queue.", tone: "plain" });
      return;
    }
    if (line && logged.current !== line.leadId) {
      setAwaiting(line.leadId);
      const why = line.result === "busy" ? "Busy." : line.result === "failed" ? `${failText(line.detail)}${line.detail ? ` (${line.detail})` : ""}.` : "No answer.";
      setNotice({ text: `${why} Log it, or press C to try again.`, tone: line.result === "failed" ? "bad" : "plain" });
    }
  };
  useEffect(() => engine.onGroup((e) => onGroup.current(e)), [engine]);

  // ---- logging an outcome ----
  const logOutcome = useCallback((lead: Lead, key: OutcomeKey, opts: { value?: number | null; callbackAt?: number | null } = {}) => {
    continuation.cancel();
    const active = engine.getSnapshot();
    if (active.starting || (active.busy && (!active.winnerKey && active.mode === "triple" || !active.lines.some((l) => l.leadId === lead.id && l.phase !== "ended")))) return;
    const t = Date.now();
    db.mutate([lead.id], (l) => withOutcome(l, key, t, latest.current.settings, { ...opts, timeZone: latest.current.clockZone }));
    logged.current = lead.id;
    const line = engine.getSnapshot().lines.find((x) => x.leadId === lead.id && x.phase !== "ended");
    if (line?.phase === "live") {
      setNotice({ text: "Logged. Hang up when you're done — the next lead loads after.", tone: "ok" });
      return;
    }
    if (line) engine.hangup();
    setAwaiting(null);
    setNotice(null);
    setCurrentId(null);
  }, [db, engine, continuation]);

  const stop = () => { setKeepDialing(false); engine.hangup(); };

  const changeTab = (next: Tab) => { if (next !== "call") setKeepDialing(false); setTab(next); };

  const skip = useCallback((lead: Lead) => {
    if (engine.getSnapshot().busy || engine.getSnapshot().starting) return;
    continuation.cancel();
    db.mutate([lead.id], (l) => requeued(l, Date.now(), "skipped"));
    setCurrentId(null);
    setAwaiting(null);
    setNotice(null);
  }, [db, engine, continuation]);

  const callLead = (id: string) => {
    setDrawer(null);
    setKeepDialing(false);
    if (engine.getSnapshot().busy || engine.getSnapshot().starting) { setTab("call"); return; }
    setCurrentId(id); setAwaiting(null); setNotice(null); setTab("call");
  };

  const openLead = (id: string) => setDrawer({ id });
  const newLead = () => setDrawer({ draft: blankLead(settings, Date.now()) });
  const drawerLead = drawer ? ("id" in drawer ? db.get(drawer.id) : drawer.draft) : undefined;

  const phoneChip = manual && !practice
    ? { dot: "ok", text: "Calling from my phone" }
    : practice
    ? { dot: phone.conn === "ready" ? "ok" : "wait", text: "Practice phone" }
    : !status
      ? { dot: "wait", text: statusErr ? "Phone offline" : "Checking phone…" }
      : issues.length
        ? { dot: "bad", text: "Phone setup" }
        : phone.conn === "ready"
          ? { dot: "ok", text: "Phone ready" }
          : phone.conn === "error"
            ? { dot: "bad", text: "Phone error" }
            : { dot: "wait", text: "Connecting…" };

  return (
    <div className="shell">
      <header className="top">
        <div className="brand"><span className="brand__mark" aria-hidden><i /><i /><i /></span>{settings.appName}</div>
        <nav className="tabs" role="tablist">
          <button className="tab" role="tab" aria-selected={tab === "call"} onClick={() => changeTab("call")}>Call<span className="tab__count num">{queue.length.toLocaleString()}</span></button>
          <button className="tab" role="tab" aria-selected={tab === "followups"} onClick={() => changeTab("followups")}>Follow-ups{dueCount > 0 && <span className={`tab__count num${fuGroups.overdue.length ? " tab__count--due" : ""}`} title={`${fuGroups.overdue.length} overdue, ${fuGroups.today.length} later today`}>{dueCount}</span>}</button>
          <button className="tab" role="tab" aria-selected={tab === "leads"} onClick={() => changeTab("leads")}>Leads<span className="tab__count num">{db.leads.length.toLocaleString()}</span></button>
          <button className="tab" role="tab" aria-selected={tab === "pipeline"} onClick={() => changeTab("pipeline")}>Pipeline</button>
        </nav>
        <div className="top__right">
          <div className="tally mono" title={`Today in ${clockZone}`}>
            <span><b>{stats.dials}</b> dials</span>
            <span><b>{stats.talks}</b> talks</span>
            <span><b>{stats.wins}</b> wins</span>
          </div>
          {!manual && activeNumbers.length > 1 && (
            <label className="from" title="Caller ID for single calls and line 1. Call 3 at once uses a different number on each line; a lead you've called before keeps the number it saw.">
              <span>From</span>
              <select className="select mono" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Caller ID">
                {activeNumbers.map((n) => <option key={n} value={n}>{prettyPhone(n)}</option>)}
              </select>
            </label>
          )}
          <button className="chip" onClick={() => { setKeepDialing(false); if (manual && !practice) setSettingsOpen(true); else setSetupOpen(true); }}>
            <span className={`dot dot--${phoneChip.dot}`} />{phoneChip.text}
          </button>
          <button className="chip" onClick={() => { setKeepDialing(false); setSettingsOpen(true); }} aria-label="Settings" title="Settings: outcomes, stages, fields, follow-up rules">Settings</button>
        </div>
      </header>

      {practice && (
        <div className="banner">
          <span><b>Practice mode.</b> Calls are simulated and these are sample leads. Nothing here touches your real list or settings.</span>
          <a href="/">Back to my real list</a>
        </div>
      )}
      {db.saveError && <div className="banner">{db.saveError}</div>}

      <LeadControls leads={db.leads} settings={settings} filters={filters} clockZone={clockZone} now={now} count={visibleLeads.length}
        disabled={phone.busy || phone.starting || !!awaiting}
        onChange={(next) => {
          setKeepDialing(false); setCurrentId(null); setNotice(null); setFilters(next);
        }}
        onClockZone={(zone) => { setKeepDialing(false); setClockZone(zone); }} />

      {tab === "call" && (
        <CallView
          settings={settings}
          manual={manual && !practice}
          onOpenLead={openLead}
          loaded={db.loaded}
          now={now}
          clockZone={clockZone}
          filtered={isFiltered(filters)}
          lead={current}
          pinned={!!pinned}
          isQueueHead={!!current && queue.find((l) => !ringing.has(l.id))?.id === current.id}
          queueSize={queue.length}
          upNext={upNext}
          phone={phone}
          phoneReady={phoneReady || (manual && !practice)}
          leadsById={db.get}
          awaiting={awaiting === current?.id}
          notice={notice}
          keepDialing={keepDialing}
          countdown={countdown}
          setKeepDialing={setKeepDialing}
          todayByOutcome={stats.byOutcome}
          onDial={dial}
          onHangup={stop}
          onMute={() => engine.toggleMute()}
          onDigit={(d) => engine.sendDigit(d)}
          onOutcome={logOutcome}
          onSkip={skip}
          onEdit={(id, patch) => db.mutate([id], (l) => ({ ...l, ...patch, updatedAt: Date.now() }))}
          onOpenSetup={() => { setKeepDialing(false); setSetupOpen(true); }}
          onGoLeads={() => setTab("leads")}
          onAdd={db.add}
          existing={db.leads}
          onUnpin={() => { setCurrentId(null); setAwaiting(null); setNotice(null); }}
        />
      )}
      {tab === "followups" && <FollowUpsView db={db} leads={visibleLeads} settings={settings} clockZone={clockZone} now={now} onOpen={openLead} onCall={callLead} />}
      {tab === "leads" && <LeadsView db={db} leads={visibleLeads} filters={filters} settings={settings} clockZone={clockZone} now={now}
        onOpen={openLead} onCall={callLead} onNew={newLead} onRestoreSettings={setSettings} />}
      {tab === "pipeline" && <PipelineView db={db} leads={visibleLeads} settings={settings} clockZone={clockZone} now={now} onOpen={openLead} />}

      {drawerLead && (
        <LeadDrawer
          key={drawerLead.id}
          lead={drawerLead}
          isNew={!!drawer && "draft" in drawer}
          settings={settings}
          clockZone={clockZone}
          now={now}
          onSave={(l) => db.add([l])}
          onClose={() => setDrawer(null)}
          onCall={callLead}
          onDelete={(id) => { setDrawer(null); if (currentId === id) setCurrentId(null); void db.remove([id]); }}
        />
      )}
      <SettingsModal open={settingsOpen} settings={settings} onSave={setSettings} onClose={() => setSettingsOpen(false)} />

      <PhoneSetup
        open={setupOpen}
        onClose={() => setSetupOpen(false)}
        practice={practice}
        status={status}
        statusErr={statusErr}
        conn={phone.conn}
        connError={phone.connError}
        from={from}
        setFrom={setFrom}
        numbers={activeNumbers}
        onRecheck={refreshStatus}
        onStatus={(s) => { setStatus(s); if (s.canConnect) void engine.connect(); }}
      />
    </div>
  );
}
