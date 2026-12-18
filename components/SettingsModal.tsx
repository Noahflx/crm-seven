"use client";
import { useEffect, useRef, useState } from "react";
import {
  MAX_OUTCOMES, PRESETS, normalizeSettings, presetSettings, slug,
  type FieldDef, type FieldType, type OutcomeAction, type OutcomeDef, type OutcomeTone, type Settings, type StageDef, type StageKind,
} from "@/lib/settings";
import { FOLLOW_UP_KINDS, type FollowUpKind } from "@/lib/types";
import { download } from "./LeadsView";

type Tab = "general" | "outcomes" | "pipeline" | "fields" | "followup" | "presets";
const TABS: { key: Tab; label: string }[] = [
  { key: "general", label: "General" },
  { key: "outcomes", label: "Call outcomes" },
  { key: "pipeline", label: "Pipeline stages" },
  { key: "fields", label: "Custom fields" },
  { key: "followup", label: "Follow-up rules" },
  { key: "presets", label: "Templates & backup" },
];

const ACTIONS: { key: OutcomeAction; label: string; hint: string }[] = [
  { key: "done", label: "Leave the call queue", hint: "Finished with calling this lead" },
  { key: "callback", label: "Ask when to call back", hint: "You pick a time; the lead returns to the queue then" },
  { key: "retry", label: "Retry later (cadence)", hint: "No contact — follows the retry schedule in Follow-up rules" },
];
const TONES: { key: OutcomeTone; label: string }[] = [
  { key: "win", label: "Win (green, counts as a win)" },
  { key: "plain", label: "Neutral" },
  { key: "again", label: "Try again (amber)" },
  { key: "stop", label: "Dead end (red)" },
];

const uniqueKey = (base: string, taken: string[]) => { let k = slug(base), n = 2; while (taken.includes(k)) k = `${slug(base)}_${n++}`; return k; };
function move<T>(list: T[], i: number, d: number): T[] { const j = i + d; if (j < 0 || j >= list.length) return list; const c = [...list]; [c[i], c[j]] = [c[j], c[i]]; return c; }

export default function SettingsModal({ open, settings, onSave, onClose }: {
  open: boolean; settings: Settings; onSave: (s: Settings) => void; onClose: () => void;
}) {
  const [s, setS] = useState<Settings>(settings);
  const [tab, setTab] = useState<Tab>("general");
  const [msg, setMsg] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) { setS(settings); setMsg(""); } }, [open, settings]);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);
  if (!open) return null;

  const set = (patch: Partial<Settings>) => setS((p) => ({ ...p, ...patch }));
  const setOutcome = (i: number, patch: Partial<OutcomeDef>) => set({ outcomes: s.outcomes.map((o, j) => (j === i ? { ...o, ...patch } : o)) });
  const setStage = (i: number, patch: Partial<StageDef>) => set({ stages: s.stages.map((o, j) => (j === i ? { ...o, ...patch } : o)) });
  const setField = (i: number, patch: Partial<FieldDef>) => set({ fields: s.fields.map((o, j) => (j === i ? { ...o, ...patch } : o)) });
  const dirty = JSON.stringify(s) !== JSON.stringify(settings);

  const save = () => {
    const clean = normalizeSettings(s);
    onSave(clean);
    onClose();
  };

  const importFile = async (f: File) => {
    try {
      const j = JSON.parse(await f.text());
      const raw = j?.settings ?? j;
      if (!raw || typeof raw !== "object" || !Array.isArray(raw.outcomes)) throw new Error("no settings in that file");
      setS(normalizeSettings(raw));
      setMsg(`Loaded settings from ${f.name}. Review, then Save.`);
    } catch (e: any) { setMsg(`Couldn't load: ${e?.message || e}`); }
  };

  return (
    <div className="dialog-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !dirty) onClose(); }}>
      <div className="dialog dialog--wide" role="dialog" aria-modal="true" aria-label="Settings">
        <div className="dialog__head">
          <h2>Settings</h2>
          <button className="btn btn--quiet btn--sm" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="settings">
          <nav className="settings__nav">
            {TABS.map((t) => <button key={t.key} className="settings__tab" aria-current={tab === t.key} onClick={() => setTab(t.key)}>{t.label}</button>)}
          </nav>
          <div className="settings__body">
            {tab === "general" && (
              <div className="stack">
                <p className="t-sub">Rename things to match how your team works. Everything here is saved in this browser and included in backups.</p>
                <div className="form-grid">
                  <L label="App name"><input className="input" value={s.appName} onChange={(e) => set({ appName: e.target.value })} /></L>
                  <L label="Main name column is a…" hint="Company, Business, Patient, Property…"><input className="input" value={s.businessLabel} onChange={(e) => set({ businessLabel: e.target.value })} /></L>
                  <L label="Contact person is a…" hint="Owner, Contact, Decision maker…"><input className="input" value={s.contactLabel} onChange={(e) => set({ contactLabel: e.target.value })} /></L>
                  <L label="Number you track per lead" hint="Deal value, Units, Seats, Profiles…"><input className="input" value={s.valueLabel} onChange={(e) => set({ valueLabel: e.target.value })} /></L>
                  <L label="That number is">
                    <select className="select" value={s.valueKind} onChange={(e) => set({ valueKind: e.target.value as Settings["valueKind"] })}>
                      <option value="money">Money</option><option value="count">A count (whole numbers)</option><option value="number">Any number</option>
                    </select>
                  </L>
                  {s.valueKind === "money" && <L label="Currency (ISO code)"><input className="input" maxLength={3} value={s.currency} onChange={(e) => set({ currency: e.target.value.toUpperCase() })} /></L>}
                </div>
                <h3 className="section__title">How calls are placed</h3>
                <label className="radio"><input type="radio" checked={s.callingMode === "telnyx"} onChange={() => set({ callingMode: "telnyx" })} />
                  <span><b>In the browser (Telnyx)</b> — click to call through your headset, 3-line dialing, caller ID rotation. Needs a Telnyx account; see the README.</span></label>
                <label className="radio"><input type="radio" checked={s.callingMode === "manual"} onChange={() => set({ callingMode: "manual" })} />
                  <span><b>From my own phone</b> — "Call" opens a tel: link (your phone app, FaceTime, Google Voice, etc.) and logs the attempt. No account or API key needed.</span></label>
                <h3 className="section__title">Tag suggestions</h3>
                <input className="input" value={s.tagSuggestions.join(", ")} onChange={(e) => set({ tagSuggestions: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) })} placeholder="hot, decision maker, referral" />
              </div>
            )}

            {tab === "outcomes" && (
              <div className="stack">
                <p className="t-sub">These are the buttons on the Call screen (keys 1–{MAX_OUTCOMES}). Each one can move the lead to a stage, ask for a value, and schedule the next step.</p>
                {s.outcomes.map((o, i) => (
                  <div key={o.key} className={`editor-card tone--${o.tone}`}>
                    <div className="row" style={{ gap: 6 }}>
                      <span className="kbd">{i + 1}</span>
                      <input className="input" style={{ flex: 1 }} value={o.label} onChange={(e) => setOutcome(i, { label: e.target.value })} aria-label="Outcome name" />
                      <button className="btn btn--sm btn--quiet" onClick={() => set({ outcomes: move(s.outcomes, i, -1) })} disabled={i === 0} aria-label="Move up">↑</button>
                      <button className="btn btn--sm btn--quiet" onClick={() => set({ outcomes: move(s.outcomes, i, 1) })} disabled={i === s.outcomes.length - 1} aria-label="Move down">↓</button>
                      <button className="btn btn--sm btn--quiet btn--danger" onClick={() => set({ outcomes: s.outcomes.filter((_, j) => j !== i) })} disabled={s.outcomes.length <= 1} aria-label="Delete outcome">✕</button>
                    </div>
                    <div className="form-grid form-grid--tight">
                      <L label="Then">
                        <select className="select" value={o.action} onChange={(e) => setOutcome(i, { action: e.target.value as OutcomeAction })}>
                          {ACTIONS.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
                        </select>
                      </L>
                      <L label="Move to stage">
                        <select className="select" value={o.stage} onChange={(e) => setOutcome(i, { stage: e.target.value })}>
                          <option value="">Don't change</option>
                          {s.stages.map((st) => <option key={st.key} value={st.key}>{st.label}</option>)}
                        </select>
                      </L>
                      <L label="Schedule a follow-up">
                        <div className="row" style={{ gap: 4 }}>
                          <select className="select" value={o.followUp?.kind ?? ""} onChange={(e) => setOutcome(i, { followUp: e.target.value ? { kind: e.target.value as FollowUpKind, days: o.followUp?.days ?? 2 } : null })}>
                            <option value="">None</option>
                            {FOLLOW_UP_KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
                          </select>
                          {o.followUp && <><span className="t-sub">in</span><input className="input input--sm" type="number" min={0} max={365} style={{ width: 64 }} value={o.followUp.days}
                            onChange={(e) => setOutcome(i, { followUp: { ...o.followUp!, days: Number(e.target.value) } })} /><span className="t-sub">days</span></>}
                        </div>
                      </L>
                      <L label="Color">
                        <select className="select" value={o.tone} onChange={(e) => setOutcome(i, { tone: e.target.value as OutcomeTone })}>
                          {TONES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
                        </select>
                      </L>
                    </div>
                    <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={o.askValue} onChange={(e) => setOutcome(i, { askValue: e.target.checked })} /><span>Ask for {s.valueLabel.toLowerCase()} when logged</span></label>
                    <p className="t-sub">{ACTIONS.find((a) => a.key === o.action)?.hint}</p>
                  </div>
                ))}
                <button className="btn" disabled={s.outcomes.length >= MAX_OUTCOMES}
                  onClick={() => set({ outcomes: [...s.outcomes, { key: uniqueKey("new outcome", s.outcomes.map((x) => x.key)), label: "New outcome", action: "done", tone: "plain", askValue: false, stage: "", followUp: null }] })}>
                  Add outcome{s.outcomes.length >= MAX_OUTCOMES ? ` (max ${MAX_OUTCOMES})` : ""}
                </button>
              </div>
            )}

            {tab === "pipeline" && (
              <div className="stack">
                <p className="t-sub">Stages are the columns on the Pipeline board, in order. "Won" and "Lost" stages count toward totals. New leads start in the first open stage.</p>
                {s.stages.map((st, i) => (
                  <div key={st.key} className="row" style={{ gap: 6 }}>
                    <input className="input" style={{ flex: 1 }} value={st.label} onChange={(e) => setStage(i, { label: e.target.value })} aria-label="Stage name" />
                    <select className="select" value={st.kind} onChange={(e) => setStage(i, { kind: e.target.value as StageKind })} aria-label="Stage type">
                      <option value="open">Open</option><option value="won">Won</option><option value="lost">Lost</option>
                    </select>
                    <button className="btn btn--sm btn--quiet" onClick={() => set({ stages: move(s.stages, i, -1) })} disabled={i === 0} aria-label="Move up">↑</button>
                    <button className="btn btn--sm btn--quiet" onClick={() => set({ stages: move(s.stages, i, 1) })} disabled={i === s.stages.length - 1} aria-label="Move down">↓</button>
                    <button className="btn btn--sm btn--quiet btn--danger" disabled={s.stages.length <= 1} aria-label="Delete stage"
                      onClick={() => set({ stages: s.stages.filter((_, j) => j !== i), outcomes: s.outcomes.map((o) => (o.stage === st.key ? { ...o, stage: "" } : o)) })}>✕</button>
                  </div>
                ))}
                <button className="btn" onClick={() => set({ stages: [...s.stages, { key: uniqueKey("stage", s.stages.map((x) => x.key)), label: "New stage", kind: "open" }] })}>Add stage</button>
                <p className="t-sub">Leads in a deleted stage show in the first column until you move them.</p>
              </div>
            )}

            {tab === "fields" && (
              <div className="stack">
                <p className="t-sub">Extra fields shown on every lead. CSV columns with the same name are imported into them automatically.</p>
                {s.fields.length === 0 && <p className="muted">No custom fields yet.</p>}
                {s.fields.map((f, i) => (
                  <div key={f.key} className="editor-card">
                    <div className="row" style={{ gap: 6 }}>
                      <input className="input" style={{ flex: 1 }} value={f.label} onChange={(e) => setField(i, { label: e.target.value })} aria-label="Field name" />
                      <select className="select" value={f.type} onChange={(e) => setField(i, { type: e.target.value as FieldType })} aria-label="Field type">
                        <option value="text">Text</option><option value="number">Number</option><option value="date">Date</option><option value="select">Dropdown</option><option value="url">Link</option>
                      </select>
                      <button className="btn btn--sm btn--quiet" onClick={() => set({ fields: move(s.fields, i, -1) })} disabled={i === 0} aria-label="Move up">↑</button>
                      <button className="btn btn--sm btn--quiet" onClick={() => set({ fields: move(s.fields, i, 1) })} disabled={i === s.fields.length - 1} aria-label="Move down">↓</button>
                      <button className="btn btn--sm btn--quiet btn--danger" onClick={() => set({ fields: s.fields.filter((_, j) => j !== i) })} aria-label="Delete field">✕</button>
                    </div>
                    {f.type === "select" && <input className="input" placeholder="Choices, comma separated" value={f.options.join(", ")}
                      onChange={(e) => setField(i, { options: e.target.value.split(",").map((x) => x.trim()) })} />}
                  </div>
                ))}
                <button className="btn" onClick={() => set({ fields: [...s.fields, { key: uniqueKey("field", s.fields.map((x) => x.key)), label: "New field", type: "text", options: [] }] })}>Add field</button>
                <p className="t-sub">Removing a field hides it; values already saved on leads are kept.</p>
              </div>
            )}

            {tab === "followup" && (
              <div className="stack">
                <h3 className="section__title">Retry cadence for no-contact calls</h3>
                <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={s.cadence.enabled} onChange={(e) => set({ cadence: { ...s.cadence, enabled: e.target.checked } })} />
                  <span>When an outcome is set to "Retry later", schedule the next attempt automatically</span></label>
                {s.cadence.enabled && <>
                  <L label="Wait this many days before each retry" hint="Comma separated. 0 = back of today's queue. Example: 0, 1, 3, 7">
                    <input className="input" value={s.cadence.days.join(", ")} onChange={(e) => set({ cadence: { ...s.cadence, days: e.target.value.split(/[,\s]+/).filter(Boolean).map(Number).filter((n) => Number.isFinite(n) && n >= 0) } })} />
                  </L>
                  <L label="Stop calling after this many tries in a row with no contact">
                    <input className="input" type="number" min={1} max={50} value={s.cadence.maxAttempts} onChange={(e) => set({ cadence: { ...s.cadence, maxAttempts: Number(e.target.value) } })} />
                  </L>
                  <p className="t-sub">Preview: {cadencePreview(s)}</p>
                </>}
                <L label="Outcome logged automatically when a 3-line batch rings out">
                  <select className="select" value={s.noAnswerOutcome} onChange={(e) => set({ noAnswerOutcome: e.target.value })}>
                    {s.outcomes.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
                  </select>
                </L>
                <h3 className="section__title">Timing</h3>
                <L label="Day-based follow-ups are due at" hint="&quot;Tomorrow&quot; / &quot;in 3 days&quot; land at this hour in your clock timezone">
                  <select className="select" value={s.followUpHour} onChange={(e) => set({ followUpHour: Number(e.target.value) })}>
                    {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{new Date(2000, 0, 1, h).toLocaleTimeString("en-US", { hour: "numeric" })}</option>)}
                  </select>
                </L>
                <label className="row" style={{ gap: 6 }}>
                  <input type="checkbox" checked={s.notifications} onChange={(e) => {
                    const on = e.target.checked;
                    if (on && typeof Notification !== "undefined" && Notification.permission === "default") void Notification.requestPermission();
                    set({ notifications: on });
                  }} />
                  <span>Desktop notification when a follow-up comes due (while the app is open)</span>
                </label>
                {s.notifications && typeof Notification !== "undefined" && Notification.permission === "denied" && <p className="note-line note-line--bad">Notifications are blocked for this site in your browser settings.</p>}
              </div>
            )}

            {tab === "presets" && (
              <div className="stack">
                <p className="t-sub">Start from a template. This replaces outcomes, stages, fields and labels; your leads are kept (leads in stages that no longer exist show in the first column).</p>
                {PRESETS.map((p) => (
                  <div key={p.key} className="editor-card">
                    <div className="row" style={{ justifyContent: "space-between" }}>
                      <div><b>{p.label}</b>{s.preset === p.key && <span className="t-sub"> · current</span>}<div className="t-sub">{p.description}</div></div>
                      <button className="btn btn--sm" onClick={() => { if (window.confirm(`Replace your current setup with the "${p.label}" template? (Click Save afterwards to keep it.)`)) { setS({ ...presetSettings(p.key), callingMode: s.callingMode, followUpHour: s.followUpHour, notifications: s.notifications }); setMsg(`Loaded "${p.label}". Review, then Save.`); } }}>Use</button>
                    </div>
                    <div className="t-sub">Outcomes: {p.settings.outcomes.map((o) => o.label).join(", ")}</div>
                  </div>
                ))}
                <h3 className="section__title">Share your setup</h3>
                <div className="row">
                  <button className="btn" onClick={() => download("crm-settings.json", JSON.stringify({ app: "crm-settings", version: 1, settings: normalizeSettings(s) }, null, 2), "application/json")}>Download settings</button>
                  <button className="btn" onClick={() => fileInput.current?.click()}>Load settings file</button>
                  <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ""; }} />
                </div>
                <p className="t-sub">Settings files contain no leads, so they're safe to share with teammates. A full Backup (Leads tab) includes both.</p>
              </div>
            )}
          </div>
        </div>
        <div className="dialog__foot">
          {msg && <span className={`note-line ${msg.startsWith("Couldn't") ? "note-line--bad" : "note-line--ok"}`} style={{ margin: 0 }}>{msg}</span>}
          <span style={{ flex: 1 }} />
          <button className="btn btn--quiet" onClick={onClose}>Cancel</button>
          <button className="btn btn--primary" onClick={save} disabled={!dirty}>Save</button>
        </div>
      </div>
    </div>
  );
}

function cadencePreview(s: Settings): string {
  const parts: string[] = [];
  for (let i = 0; i < s.cadence.maxAttempts - 1; i++) {
    const d = s.cadence.days[Math.min(i, s.cadence.days.length - 1)] ?? 1;
    parts.push(d === 0 ? "same day" : `+${d}d`);
  }
  return `call 1 → ${parts.map((p, i) => `${p} call ${i + 2}`).join(" → ")}${parts.length ? " → " : " "}stop`;
}

function L({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small className="t-sub">{hint}</small>}</label>;
}
