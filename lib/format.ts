// Small display helpers (local time).

export function ago(ts: number | null | undefined, now = Date.now()): string {
  if (!ts) return "";
  const s = Math.round((now - ts) / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24 && new Date(ts).getDate() === new Date(now).getDate()) return `${h}h ago`;
  const d = new Date(ts);
  const y = new Date(now); y.setDate(y.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return "yesterday";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function when(ts: number, now = Date.now(), timeZone?: string): string {
  const d = new Date(ts);
  const time = d.toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit", ...(timeZone ? { timeZoneName: "short" as const } : {}) });
  const dateKey = (n: number) => new Date(n).toLocaleDateString("en-CA", { timeZone });
  if (dateKey(ts) === dateKey(now)) return `today ${time}`;
  // Calendar-day comparison remains correct on 23- and 25-hour DST days.
  const today = dateKey(now);
  const next = new Date(`${today}T12:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
  if (dateKey(ts) === next.toISOString().slice(0, 10)) return `tomorrow ${time}`;
  return `${d.toLocaleDateString("en-US", { timeZone, weekday: "short", month: "short", day: "numeric" })} ${time}`;
}

export const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.max(0, sec) % 60).padStart(2, "0")}`;

export const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString()} ${n === 1 ? one : many}`;
