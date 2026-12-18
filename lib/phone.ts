// US/Canada phone helpers. Leads come from scraped CSVs in every format
// ("(510) 555-0142", "510.555.0142 ext 4", "+1 510 555 0142"), and Telnyx wants E.164.

export function digitsOf(raw: string | null | undefined): string {
  return String(raw ?? "").replace(/\D/g, "");
}

// "+15105550142" for anything that is clearly a 10-digit NANP number; "" otherwise.
// Extensions ("x12", "ext. 4") are dropped — the main line is what we can dial.
export function toE164(raw: string | null | undefined): string {
  const main = String(raw ?? "").split(/(?:ext\.?|extension|x|#)\s*\d+\s*$/i)[0];
  let d = digitsOf(main);
  if (d.length === 11 && d.startsWith("1")) d = d.slice(1);
  if (d.length !== 10) return "";
  // NANP: area code and exchange can't start with 0 or 1
  if (d[0] === "0" || d[0] === "1" || d[3] === "0" || d[3] === "1") return "";
  return "+1" + d;
}

// "(510) 555-0142" from an E.164 or loose number; falls back to the raw text.
export function prettyPhone(raw: string | null | undefined): string {
  const e = toE164(raw);
  if (!e) return String(raw ?? "").trim();
  const d = e.slice(2);
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}
