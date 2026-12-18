"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ago, mmss, plural, when } from "@/lib/format";
import { prettyPhone } from "@/lib/phone";
import { clockTime, leadTimeZone, timestampAtLocal, tomorrowNine } from "@/lib/leadFilters";
import { failText, type EngineSnapshot, type Line } from "@/lib/phoneline";
import { historyText } from "@/lib/history";
import { nextFollowUp } from "@/lib/queue";
import { formatValue, outcomeLabel, stageLabel, type OutcomeDef, type Settings } from "@/lib/settings";
import { followUpKindLabel, type DialMode, type Lead, type OutcomeKey } from "@/lib/types";
import { useImport } from "./Import";

type Props = {
  settings: Settings;
  manual: boolean;          // calling from your own phone (tel: links), no Telnyx
  loaded: boolean;
  now: number;
  clockZone: string;
  filtered: boolean;
  lead: Lead | undefined;
  pinned: boolean;
  isQueueHead: boolean;
  queueSize: number;
  upNext: Lead[];
  phone: EngineSnapshot;
  phoneReady: boolean;
  leadsById: (id: string) => Lead | undefined;
  awaiting: boolean;
  notice: { text: string; tone: "ok" | "bad" | "plain" } | null;
  keepDialing: boolean;
  countdown: number | null;
  setKeepDialing: (v: boolean) => void;
  todayByOutcome: Record<string, number>;
  onDial: (mode: DialMode) => void;
  onHangup: () => void;
  onMute: () => void;
  onDigit: (d: string) => void;
  onOutcome: (lead: Lead, key: OutcomeKey, opts?: { value?: number | null; callbackAt?: number | null }) => void;
  onOpenLead: (id: string) => void;
  onSkip: (lead: Lead) => void;
  onEdit: (id: string, patch: Partial<Lead>) => void;
  onOpenSetup: () => void;
  onGoLeads: () => void;
  onAdd: (leads: Lead[]) => void;
  existing: Lead[];
  onUnpin: () => void;
};

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"];

export default function CallView(p: Props) {
  const { lead, phone } = p;
  const S = p.settings;
  const [ask, setAsk] = useState<null | { key: string; type: "value" | "callback" }>(null);
  const [value, setValue] = useState<number | null>(null);
  const [keypad, setKeypad] = useState(false);
  const [, setTick] = useState(0);

  const live = phone.lines.find((l) => l.phase === "live");
  const ringingThree = phone.busy && phone.mode === "triple" && !phone.winnerKey;
  const myLine = lead ? phone.lines.find((l) => l.leadId === lead.id) : undefined;
  const onThisLead = !!(myLine && myLine.phase !== "ended");

  useEffect(() => { setAsk(null); setKeypad(false); }, [lead?.id]);
  useEffect(() => { if (!live) setKeypad(false); }, [live?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!phone.busy) return;
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [phone.busy]);

  const choose = (o: OutcomeDef | undefined) => {
    if (!o || !lead || ringingThree || phone.starting) return;
    if (o.askValue) { setValue(lead.value ?? (S.valueKind === "count" ? 1 : null)); setAsk({ key: o.key, type: "value" }); return; }
    if (o.action === "callback") { setAsk({ key: o.key, type: "callback" }); return; }
    p.onOutcome(lead, o.key);
  };
  const saveValue = (v: number | null) => { if (lead && ask) { p.onOutcome(lead, ask.key, { value: v }); setAsk(null); } };
  const saveCallback = (at: number | null) => { if (lead && ask) { p.onOutcome(lead, ask.key, { callbackAt: at }); setAsk(null); } };

  // hotkeys
  const hk = useRef({ p, ask, keypad, live, lead, ringingThree, choose });
  hk.current = { p, ask, keypad, live, lead, ringingThree, choose };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const el = e.target as HTMLElement | null;
      if (el && (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.isContentEditable)) return;
      if (document.querySelector("dialog[open]")) return;
      const { p, ask, keypad, live, lead, ringingThree, choose } = hk.current;
      const k = e.key.toLowerCase();
      if (keypad && live && /^[0-9*#]$/.test(e.key)) { p.onDigit(e.key); e.preventDefault(); return; }
      if (k === "escape") {
        if (ask) setAsk(null);
        else if (keypad) setKeypad(false);
        else if (p.phone.busy || p.phone.starting || p.countdown != null) p.onHangup();
        e.preventDefault();
        return;
      }
      if (ask) return;
      if (k === "c") { if (!p.phone.busy && !p.phone.starting) p.onDial(p.manual ? "manual" : "single"); }
      else if (k === "x") { if (!p.manual && !p.phone.busy && !p.phone.starting && !p.awaiting) p.onDial("triple"); }
      else if (k === "d") { if (lead) p.onOpenLead(lead.id); }
      else if (k === "h") { if (p.phone.busy || p.phone.starting || p.countdown != null) p.onHangup(); }
      else if (k === "m") { if (live) p.onMute(); }
      else if (k === "k") { if (live) setKeypad((v) => !v); }
      else if (k === "s") { if (lead && !p.phone.busy) p.onSkip(lead); }
      else if (/^[1-9]$/.test(k)) { if (!ringingThree) choose(p.settings.outcomes[Number(k) - 1]); }
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const imp = useImport(p.existing, p.onAdd, S);

  if (!p.loaded) return <div className="call-grid"><div className="sheet lead muted">Loading your leads…</div></div>;

  if (!lead && !phone.busy) {
    const hasLeads = p.existing.length > 0;
    return (
      <div style={{ paddingTop: 24 }}>
        {hasLeads ? (
          <div className="sheet empty">
            <h2>{p.filtered ? "No queued leads match these filters" : "The queue is empty"}</h2>
            <p>{p.filtered ? "Change the filters above, or check Follow-ups and Leads for scheduled and completed leads." : "Bring a group back from Leads, wait for a scheduled follow-up, or import a new list."}</p>
            <div className="row" style={{ justifyContent: "center" }}>
              <button className="btn btn--primary" onClick={p.onGoLeads}>Go to Leads</button>
              <button className="btn" onClick={imp.pick}>Import CSV</button>
            </div>
          </div>
        ) : (
          <div className={`drop empty ${imp.over ? "drop--over" : ""}`} {...imp.dropProps}>
            <h2>Bring in your lead list</h2>
            <p>Drop a CSV here or pick one. Columns are matched by name — company, contact, phone, email, industry, city, website, value, stage, tags and your custom fields. Everything else is kept with the lead.</p>
            <button className="btn btn--primary" onClick={imp.pick}>Choose a CSV</button>
            {imp.error && <p className="note-line note-line--bad">{imp.error}</p>}
          </div>
        )}
        {imp.done && <p className="note-line note-line--ok" style={{ textAlign: "center" }}>{imp.done}</p>}
        {imp.ui}
      </div>
    );
  }

  return (
    <div className="call-grid">
      <div className="stack">
        {!p.manual && <Lamps phone={phone} leadsById={p.leadsById} />}

        {ringingThree || !lead ? (
          <section className="sheet lead">
            <div className="lead__eyebrow">Dialing {plural(phone.lines.length, "line")}</div>
            <h1 className="lead__name">Waiting for someone to pick up…</h1>
            <p className="muted" style={{ margin: "8px 0 0" }}>The first person who answers shows up here and the other lines hang up. Lines that ring out are logged as {outcomeLabel(S, S.noAnswerOutcome)}.</p>
            <div className="dialbar">
              <button className="btn call-btn call-btn--hang" onClick={p.onHangup}>Hang up all <span className="kbd">H</span></button>
            </div>
          </section>
        ) : (
          <section className="sheet lead">
            <div className="lead__eyebrow">
              <span>{onThisLead && myLine?.phase === "live" ? "On the call" : eyebrow(lead, p.pinned && !p.isQueueHead, p.queueSize, p.clockZone, S)}</span>
              <span className="row" style={{ gap: 6 }}>
                {p.pinned && !p.isQueueHead && !phone.busy && <button className="btn btn--quiet btn--sm" onClick={p.onUnpin}>Back to the queue</button>}
                <button className="btn btn--quiet btn--sm" onClick={() => p.onOpenLead(lead.id)}>Details <span className="kbd">D</span></button>
              </span>
            </div>
            <h1 className="lead__name">{lead.business}</h1>
            <div className="lead__owner">
              <span className="muted">{S.contactLabel}</span>
              <OwnerField lead={lead} label={S.contactLabel} onSave={(owner) => p.onEdit(lead.id, { owner })} />
            </div>
            <div className="lead__phone mono">
              <a href={`tel:${lead.e164}`} title="Call from your own phone or computer">{prettyPhone(lead.phone || lead.e164)}</a>
              {lead.email && <a className="lead__email" href={`mailto:${lead.email}`}>{lead.email}</a>}
            </div>
            <LeadSummary lead={lead} settings={S} now={p.now} clockZone={p.clockZone} />
            <div className="lead__meta">
              {lead.industry && <span>{lead.industry}</span>}
              {lead.area && <span>{lead.area}</span>}
              <span title={leadTimeZone(lead) || "No timezone provided"}>{leadTimeZone(lead) ? `Local time: ${clockTime(p.now, leadTimeZone(lead))}` : "Timezone unknown"}</span>
              {lead.rating && <span className="num">★ {lead.rating}{lead.reviews ? ` (${lead.reviews})` : ""}</span>}
              {!lead.rating && lead.reviews && <span className="num">{lead.reviews} reviews</span>}
              {lead.website && <a href={href(lead.website)} target="_blank" rel="noreferrer">Website</a>}
              {lead.maps && <a href={href(lead.maps)} target="_blank" rel="noreferrer">Map</a>}
            </div>

            <div className="dialbar">
              {!phone.busy && !phone.starting && (
                <>
                  <button className="btn call-btn call-btn--go" onClick={() => p.onDial(p.manual ? "manual" : "single")}
                    title={p.manual ? "Opens your phone app (tel: link) and logs the call" : undefined}>{p.manual ? "Call from my phone" : "Call"} <span className="kbd">C</span></button>
                  {!p.manual && <>
                    <button className="btn call-btn call-btn--three" disabled={p.awaiting} onClick={() => p.onDial("triple")}>Call 3 at once <span className="kbd">X</span></button>
                    <label className="toggle" title="After 3 lines ring out with no answer, dial the next 3 automatically">
                      <input type="checkbox" checked={p.keepDialing} onChange={(e) => p.setKeepDialing(e.target.checked)} />
                      Keep dialing
                    </label>
                  </>}
                </>
              )}
              {phone.starting && <button className="btn call-btn call-btn--hang" onClick={p.onHangup}>Cancel call <span className="kbd">H</span></button>}
              {phone.busy && onThisLead && myLine && (
                <div className="dialbar__live">
                  <span className="timer mono">{myLine.phase === "live" && myLine.answeredAt ? mmss(Math.floor((Date.now() - myLine.answeredAt) / 1000)) : myLine.phase === "ringing" ? "Ringing" : "Dialing"}</span>
                  {myLine.phase === "live" && (
                    <>
                      <button className="btn" onClick={p.onMute} aria-pressed={phone.muted}>{phone.muted ? "Unmute" : "Mute"} <span className="kbd">M</span></button>
                      <button className="btn" onClick={() => setKeypad((v) => !v)} aria-pressed={keypad}>Keypad <span className="kbd">K</span></button>
                    </>
                  )}
                  <button className="btn call-btn call-btn--hang" onClick={p.onHangup}>Hang up <span className="kbd">H</span></button>
                </div>
              )}
              {phone.busy && !onThisLead && <span className="muted">Another call is in progress.</span>}
            </div>
            {p.countdown != null && <div className="row" role="status" style={{ marginTop: 12 }}>
              <span>Next batch in {p.countdown}s</span>
              <button className="btn call-btn--hang" onClick={p.onHangup}>Stop <span className="kbd">H</span></button>
            </div>}
            {keypad && live && (
              <div className="quick" style={{ maxWidth: 260 }}>
                {KEYS.map((k) => <button key={k} className="mono" onClick={() => p.onDigit(k)} style={{ width: 48, height: 36 }}>{k}</button>)}
              </div>
            )}
            <div className={`note-line ${p.notice?.tone === "bad" ? "note-line--bad" : p.notice?.tone === "ok" ? "note-line--ok" : ""}`} role="status">
              {p.notice?.text ?? (!p.phoneReady && !p.manual ? <>Phone isn't ready — <button className="btn btn--quiet btn--sm" onClick={p.onOpenSetup}>open Phone setup</button></> : "")}
            </div>
          </section>
        )}

        {lead && !ringingThree && <LeadNotes key={lead.id} lead={lead} settings={S} clockZone={p.clockZone} onEdit={p.onEdit} />}
      </div>

      <aside className="stack">
        <section className={`sheet pad ${p.awaiting ? "pad--ask" : ""}`}>
          <div className="pad__head">
            <h2 className="pad__title">{p.awaiting ? "Call ended — how did it go?" : "Outcome"}</h2>
            <span className="small">today</span>
          </div>
          <ul className="pad__list">
            {S.outcomes.map((o, i) => (
              <li key={o.key}>
                <button className={`outcome outcome--${o.tone}`} disabled={!lead || ringingThree || phone.starting} aria-pressed={ask?.key === o.key} onClick={() => choose(o)}>
                  <span className="kbd">{i + 1}</span>
                  <span className="outcome__label">
                    {o.label}
                    <span className="outcome__hint">{outcomeHint(o, S)}</span>
                  </span>
                  <span className="outcome__count num">{p.todayByOutcome[o.key] || ""}</span>
                </button>
                {ask?.key === o.key && ask.type === "value" && (
                  <ValueAsk settings={S} value={value} setValue={setValue} onSave={saveValue} onCancel={() => setAsk(null)} label={o.label} />
                )}
                {ask?.key === o.key && ask.type === "callback" && <CallbackAsk clockZone={p.clockZone} onSave={saveCallback} onCancel={() => setAsk(null)} />}
              </li>
            ))}
          </ul>
          <p className="small" style={{ margin: 0, padding: "0 18px 14px" }}>
            Change what these buttons do in Settings. Bring any group back from Leads.
          </p>
        </section>

        <section className="sheet">
          <div className="pad__head">
            <h2 className="pad__title">Up next</h2>
            <span className="small num">{plural(p.queueSize, "lead")} in queue</span>
          </div>
          {p.upNext.length === 0 && <div className="upnext__row muted">Nothing else queued.</div>}
          {p.upNext.map((l) => (
            <div className="upnext__row" key={l.id}>
              <span className="upnext__name">{l.business}</span>
              <span className="mono small">{prettyPhone(l.phone || l.e164)}</span>
              <span className="upnext__sub">{[l.callbackAt ? `Follow-up ${when(l.callbackAt, p.now, p.clockZone)}` : "", l.owner, l.area].filter(Boolean).join(" · ")}</span>
            </div>
          ))}
          {lead && !phone.busy && p.isQueueHead && (
            <div className="section" style={{ paddingTop: 10, paddingBottom: 12 }}>
              <button className="btn btn--quiet btn--sm" onClick={() => p.onSkip(lead)}>Skip this one <span className="kbd">S</span></button>
            </div>
          )}
        </section>
      </aside>
      {imp.ui}
    </div>
  );
}

function eyebrow(lead: Lead, pinned: boolean, queueSize: number, clockZone: string, settings: Settings): string {
  const now = Date.now();
  const last = lead.history.filter((h) => h.kind === "outcome").at(-1);
  const parts: string[] = [];
  if (lead.status === "queued" && lead.callbackAt && lead.callbackAt <= now) parts.push(`Follow-up call due (${when(lead.callbackAt, now, clockZone)})`);
  else if (pinned && lead.status === "done") parts.push("Opened from Leads");
  else if (lead.attempts === 0) parts.push(pinned ? "New lead" : `Next of ${queueSize.toLocaleString()}`);
  if (lead.attempts > 0) parts.push(`Called ${lead.attempts}×${lead.lastCallAt ? `, last ${ago(lead.lastCallAt, now)}` : ""}`);
  if (last && last.kind === "outcome") parts.push(`last: ${outcomeLabel(settings, last.outcome, last.label)}`);
  return parts.join(" · ");
}

const href = (u: string) => (/^https?:\/\//i.test(u) ? u : `https://${u}`);

function outcomeHint(o: OutcomeDef, s: Settings): string {
  const parts: string[] = [];
  if (o.action === "callback") parts.push("pick when to call back");
  else if (o.action === "retry") parts.push(s.cadence.enabled ? "retry on cadence" : "out of queue");
  if (o.askValue) parts.push(`asks ${s.valueLabel.toLowerCase()}`);
  if (o.stage) parts.push(`→ ${stageLabel(s, o.stage)}`);
  if (o.followUp) parts.push(`${followUpKindLabel(o.followUp.kind).toLowerCase()} ${o.followUp.days === 0 ? "today" : `in ${plural(o.followUp.days, "day")}`}`);
  return parts.join(" · ");
}

function LeadSummary({ lead, settings, now, clockZone }: { lead: Lead; settings: Settings; now: number; clockZone: string }) {
  const next = nextFollowUp(lead);
  return (
    <div className="lead__summary">
      <span className="pill">{stageLabel(settings, lead.stage)}</span>
      {lead.value != null && <span className="pill pill--value">{settings.valueLabel}: {formatValue(settings, lead.value)}</span>}
      {next && <span className={`pill ${next.at <= now ? "pill--due" : ""}`}>{followUpKindLabel(next.kind)} {when(next.at, now, clockZone)}</span>}
      {lead.tags.map((t) => <span key={t} className="pill pill--tag">#{t}</span>)}
    </div>
  );
}

function OwnerField({ lead, label, onSave }: { lead: Lead; label: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(lead.owner);
  useEffect(() => setV(lead.owner), [lead.id, lead.owner]);
  return (
    <input className="owner-input" value={v} placeholder="add a name" aria-label={label}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => { if (v.trim() !== lead.owner) onSave(v.trim()); }}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === "Escape") (e.target as HTMLInputElement).blur(); }} />
  );
}

function LeadNotes({ lead, settings, clockZone, onEdit }: { lead: Lead; settings: Settings; clockZone: string; onEdit: (id: string, patch: Partial<Lead>) => void }) {
  const [notes, setNotes] = useState(lead.notes);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draft = useRef(lead.notes);
  const dirty = useRef(false);
  const editRef = useRef(onEdit);
  editRef.current = onEdit;
  const flush = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (dirty.current) { dirty.current = false; editRef.current(lead.id, { notes: draft.current }); }
  };
  useEffect(() => () => flush(), []); // keyed by lead.id; flush before switching leads
  const save = (v: string) => {
    draft.current = v;
    dirty.current = true;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, 500);
  };
  const extra = Object.entries(lead.extra || {});
  const history = useMemo(() => [...lead.history].reverse().slice(0, 8), [lead.history]);
  return (
    <section className="sheet">
      <div className="section">
        <h2 className="section__title">Notes</h2>
        <textarea className="textarea" value={notes} placeholder="Who you talked to, best time to reach them, what they said…"
          onChange={(e) => { setNotes(e.target.value); save(e.target.value); }}
          aria-label="Lead notes" onBlur={flush} />
      </div>
      {extra.length > 0 && (
        <div className="section">
          <h2 className="section__title">Details</h2>
          <dl className="details">
            {extra.map(([k, v]) => (
              <div key={k} style={{ display: "contents" }}>
                <dt>{k}</dt>
                <dd>{/^https?:\/\//i.test(v) ? <a href={v} target="_blank" rel="noreferrer">{v.replace(/^https?:\/\/(www\.)?/i, "").slice(0, 60)}</a> : v}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      {history.length > 0 && (
        <div className="section">
          <h2 className="section__title">History</h2>
          <ul className="history">
            {history.map((h, i) => (
              <li key={i}>
                <span>{historyText(h, settings, clockZone)}</span>
                <time>{ago(h.at)}</time>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function ValueAsk({ settings, label, value, setValue, onSave, onCancel }: {
  settings: Settings; label: string; value: number | null; setValue: (n: number | null) => void; onSave: (v: number | null) => void; onCancel: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const count = settings.valueKind === "count";
  const quick = count ? [1, 2, 3, 4, 5, 10] : [];
  const save = () => onSave(value == null ? null : count ? Math.max(1, Math.round(value)) : value);
  return (
    <div className="ask">
      <p className="ask__q">{label}: {settings.valueLabel.toLowerCase()}?</p>
      <div className="stepper">
        {count && <button className="stepper__btn" onClick={() => setValue(Math.max(1, (value ?? 1) - 1))} aria-label="One fewer">−</button>}
        <input ref={ref} className="stepper__value mono" type="number" min={0} step={count ? 1 : "any"} value={value ?? ""} aria-label={settings.valueLabel}
          placeholder={settings.valueKind === "money" ? settings.currency : ""}
          style={count ? undefined : { width: 140 }}
          onChange={(e) => setValue(e.target.value === "" ? null : Math.max(0, Number(e.target.value)))}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } if (e.key === "Escape") { e.preventDefault(); onCancel(); } }} />
        {count && <button className="stepper__btn" onClick={() => setValue((value ?? 0) + 1)} aria-label="One more">+</button>}
      </div>
      {quick.length > 0 && <div className="quick">
        {quick.map((n) => <button key={n} aria-pressed={value === n} onClick={() => setValue(n)}>{n}</button>)}
      </div>}
      <div className="ask__row">
        <button className="btn btn--primary" onClick={save}>Save{value != null ? ` ${formatValue(settings, value)}` : ""}</button>
        {!count && <button className="btn" onClick={() => onSave(null)}>Skip value</button>}
        <button className="btn btn--quiet" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function CallbackAsk({ clockZone, onSave, onCancel }: { clockZone: string; onSave: (at: number | null) => void; onCancel: () => void }) {
  const [pick, setPick] = useState("");
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  const pickedAt = timestampAtLocal(pick, clockZone);
  return (
    <div className="ask ask--neutral" onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); onCancel(); } }}>
      <p className="ask__q">When should we call back?</p>
      <p className="small">Times in {clockZone.replaceAll("_", " ")}.</p>
      <div className="when">
        <button ref={first} onClick={() => onSave(null)}>Back of the queue <span className="kbd">↵</span></button>
        <button onClick={() => onSave(Date.now() + 60 * 60_000)}>In 1 hr</button>
        <button onClick={() => onSave(Date.now() + 3 * 60 * 60_000)}>In 3 hrs</button>
        <button onClick={() => onSave(tomorrowNine(Date.now(), clockZone))}>Tomorrow 9am</button>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <input className="input" type="datetime-local" value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Pick a call-back time" />
        <button className="btn btn--sm" disabled={pickedAt === null} onClick={() => { if (pickedAt !== null) onSave(pickedAt); }}>Set time</button>
        <button className="btn btn--quiet btn--sm" onClick={onCancel}>Cancel</button>
      </div>
      {pick && pickedAt === null && <p role="alert" className="small">That local time does not exist in this timezone. Choose another time.</p>}
    </div>
  );
}

function Lamps({ phone, leadsById }: { phone: EngineSnapshot; leadsById: (id: string) => Lead | undefined }) {
  const slots: (Line | undefined)[] = [phone.lines[0], phone.lines[1], phone.lines[2]];
  return (
    <div className="lamps" aria-label="Phone lines">
      {slots.map((line, i) => {
        if (!line) return (
          <div key={i} className="lamp lamp--idle"><span className="lamp__dot" /><span className="lamp__name">Line {i + 1}</span></div>
        );
        const lead = leadsById(line.leadId);
        const cls = line.phase === "live" ? "lamp--live" : line.phase === "ended" ? "lamp--ended" : "lamp--ringing";
        return (
          <div key={line.key} className={`lamp ${cls}`}>
            <span className="lamp__dot" />
            <span className="lamp__name">{lead?.business ?? prettyPhone(line.to)}</span>
            <span className="lamp__state" title={[line.from ? `From ${prettyPhone(line.from)}` : "", line.detail].filter(Boolean).join(" · ") || undefined}>
              {lampText(line)}{line.from ? <span className="lamp__from mono"> · from {line.from.slice(-4)}</span> : null}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function lampText(l: Line): string {
  const secs = (from: number, to = Date.now()) => mmss(Math.max(0, Math.floor((to - from) / 1000)));
  if (l.phase === "dialing") return "Dialing…";
  if (l.phase === "ringing") return `Ringing ${secs(l.startedAt)}`;
  if (l.phase === "live") return `Connected ${l.answeredAt ? secs(l.answeredAt) : ""}`;
  if (l.role === "winner") return `Talked ${l.answeredAt ? secs(l.answeredAt, l.endedAt ?? Date.now()) : ""}`;
  if (l.result === "dropped") return "Cut — another line answered";
  if (l.result === "instant") return "Machine pickup — hung up";
  if (l.result === "canceled") return "Stopped — back in queue";
  if (l.result === "busy") return "Busy";
  if (l.result === "failed") return failText(l.detail);
  return l.detail === "you hung up" ? "Hung up" : "No answer";
}
