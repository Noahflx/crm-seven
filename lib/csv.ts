// CSV in and out. Parsing is RFC 4180 (quoted fields, doubled quotes, newlines
// inside quotes), sniffs comma / tab / semicolon, and strips a UTF-8 BOM.
// Column mapping is by header name so any scraped lead sheet works without setup.

import { toE164 } from "./phone";
import type { Lead } from "./types";
import { blankLead } from "./queue";
import { normalizeSettings, type Settings } from "./settings";

export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.slice(0, src.search(/\r?\n|$/));
  const counts = { ",": 0, "\t": 0, ";": 0 } as Record<string, number>;
  let inQ = false;
  for (const ch of firstLine) {
    if (ch === '"') inQ = !inQ;
    else if (!inQ && ch in counts) counts[ch]++;
  }
  const [best, hits] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  const delim = hits > 0 ? best : ",";

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === "") { quoted = true; continue; }
    if (ch === delim) { row.push(field); field = ""; continue; }
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
      continue;
    }
    field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  return rows;
}

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// Lead field → header names that mean it, best first.
const FIELD_HEADERS: Record<string, string[]> = {
  business: ["company", "business", "business name", "company name", "name", "title", "account"],
  owner: ["owner", "owner name", "contact", "contact name", "decision maker", "full name"],
  phone: ["owner phone", "direct phone", "owner cell", "cell", "mobile", "phone", "phone number", "telephone", "tel", "number", "business phone"],
  industry: ["industry", "category", "trade", "niche", "vertical", "type", "service"],
  timeZone: ["time zone", "timezone", "iana time zone", "iana timezone"],
  area: ["city", "area", "location", "market", "county", "region"],
  website: ["website", "site", "url", "web", "domain"],
  maps: ["google maps", "maps", "maps url", "google maps url", "gbp", "gbp url", "place url", "maps link"],
  reviews: ["google reviews", "reviews", "review count", "reviews count"],
  rating: ["google rating", "rating", "stars"],
  notes: ["notes", "note", "comments"],
  email: ["email", "email address", "e mail", "owner email", "contact email", "work email"],
  value: ["deal value", "value", "amount", "deal size", "profiles", "estimated value"],
  stage: ["stage", "pipeline stage", "deal stage", "status"],
  tags: ["tags", "tag", "labels", "label"],
};

export type ColumnMap = Partial<Record<keyof typeof FIELD_HEADERS, number>>;

export function mapColumns(header: string[]): ColumnMap {
  const h = header.map(norm);
  const used = new Set<number>();
  const map: ColumnMap = {};
  for (const [field, names] of Object.entries(FIELD_HEADERS)) {
    for (const name of names) {
      const idx = h.findIndex((x, i) => !used.has(i) && x === name);
      if (idx >= 0) { map[field as keyof ColumnMap] = idx; used.add(idx); break; }
    }
  }
  return map;
}

export const FIELD_LABELS: Record<string, string> = {
  business: "Business", owner: "Owner", phone: "Phone", industry: "Industry", timeZone: "Time zone", area: "Area",
  website: "Website", maps: "Google Maps", reviews: "Reviews", rating: "Rating", notes: "Notes",
  email: "Email", value: "Value", stage: "Stage", tags: "Tags",
};

export type ImportPreview = {
  header: string[];
  map: ColumnMap;
  leads: Lead[];        // ready to insert (deduped against `existing`)
  duplicates: number;
  noPhone: number;
  rows: number;
  customFields: { label: string; header: string }[];
};

export { newId } from "./queue";

export function previewImport(text: string, source: string, existingE164: Set<string>, now = Date.now(), settingsIn?: Settings): ImportPreview {
  const settings = settingsIn ?? normalizeSettings(null);
  const rows = parseCsv(text);
  if (rows.length < 2) return { header: rows[0] ?? [], map: {}, leads: [], duplicates: 0, noPhone: 0, rows: 0, customFields: [] };
  const header = rows[0].map((c) => c.trim());
  // Custom fields from Settings claim their columns first (matched by label).
  const customIdx = new Map<string, number>();
  for (const f of settings.fields) {
    const idx = header.findIndex((h) => norm(h) === norm(f.label) || norm(h) === norm(f.key));
    if (idx >= 0) customIdx.set(f.key, idx);
  }
  const claimed = new Set(customIdx.values());
  const map = mapColumns(header.map((h, i) => (claimed.has(i) ? "" : h)));
  const firstIdx = header.map(norm).indexOf("first name");
  const lastIdx = header.map(norm).indexOf("last name");
  const mappedIdx = new Set<number>([...Object.values(map) as number[], ...claimed]);
  const stageFor = (v: string) => {
    const n = norm(v);
    return n ? settings.stages.find((st) => norm(st.label) === n || norm(st.key) === n)?.key : undefined;
  };

  const seen = new Set(existingE164);
  const leads: Lead[] = [];
  let duplicates = 0, noPhone = 0;
  rows.slice(1).forEach((r, i) => {
    const get = (k: keyof ColumnMap) => (map[k] != null ? (r[map[k]!] ?? "").trim() : "");
    let phone = get("phone");
    let e164 = toE164(phone);
    if (!e164) {
      // fall back to any other column that holds a dialable number
      for (let c = 0; c < r.length; c++) {
        if (c === map.phone) continue;
        if (/phone|cell|mobile|tel/i.test(header[c] ?? "") && toE164(r[c])) { phone = r[c].trim(); e164 = toE164(r[c]); break; }
      }
    }
    if (!e164) { noPhone++; return; }
    if (seen.has(e164)) { duplicates++; return; }
    seen.add(e164);
    let owner = get("owner");
    if (!owner && (firstIdx >= 0 || lastIdx >= 0)) owner = [r[firstIdx] ?? "", r[lastIdx] ?? ""].join(" ").trim();
    const extra: Record<string, string> = {};
    header.forEach((name, c) => {
      if (mappedIdx.has(c) || c === firstIdx || c === lastIdx) return;
      const v = (r[c] ?? "").trim();
      if (name && v) extra[name] = v;
    });
    const fields: Record<string, string> = {};
    for (const [key, c] of customIdx) { const v = (r[c] ?? "").trim(); if (v) fields[key] = v; }
    const valueText = get("value").replace(/[^0-9.\-]/g, "");
    const value = valueText && Number.isFinite(Number(valueText)) ? Number(valueText) : null;
    const stage = stageFor(get("stage"));
    if (get("stage") && !stage) extra[header[map.stage!]] = get("stage");
    leads.push(blankLead(settings, now, {
      business: get("business") || owner || phone,
      owner,
      phone,
      e164,
      email: get("email"),
      industry: get("industry"),
      timeZone: get("timeZone"),
      area: get("area"),
      website: get("website"),
      maps: get("maps"),
      reviews: get("reviews"),
      rating: get("rating"),
      extra,
      fields,
      tags: [...new Set(get("tags").split(/[,;|]/).map((t) => t.trim()).filter(Boolean))],
      notes: get("notes"),
      source,
      value,
      ...(stage ? { stage } : {}),
      queueAt: now + i,
    }));
  });
  const customFields = settings.fields.filter((f) => customIdx.has(f.key)).map((f) => ({ label: f.label, header: header[customIdx.get(f.key)!] }));
  return { header, map, leads, duplicates, noPhone, rows: rows.length - 1, customFields };
}

const esc = (v: unknown) => {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((r) => r.map(esc).join(",")).join("\n") + "\n";
}
