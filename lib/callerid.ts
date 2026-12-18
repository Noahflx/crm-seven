// Which of our numbers each line calls from.
//   • Call 3 at once: every line gets a different number (round-robin only if
//     there are more lines than numbers).
//   • A lead that was called before keeps the number it already saw when that
//     number is free, so a call-back lands on a number they recognise.
//   • A single call uses the lead's previous number, else the chosen caller ID.

export function assignCallerIds(
  leads: { id: string; lastFrom?: string | null }[],
  numbers: string[],
  preferred: string,
): Map<string, string> {
  const out = new Map<string, string>();
  if (!numbers.length || !leads.length) return out;

  if (leads.length === 1) {
    const l = leads[0];
    out.set(l.id, l.lastFrom && numbers.includes(l.lastFrom) ? l.lastFrom : numbers.includes(preferred) ? preferred : numbers[0]);
    return out;
  }

  const free = [...numbers];
  // start the rotation at the chosen caller ID so line 1 matches the header
  const p = free.indexOf(preferred);
  if (p > 0) free.push(...free.splice(0, p));

  const take = (n: string) => { const i = free.indexOf(n); if (i >= 0) free.splice(i, 1); };
  for (const l of leads) {
    if (l.lastFrom && free.includes(l.lastFrom)) { out.set(l.id, l.lastFrom); take(l.lastFrom); }
  }
  let wrap = 0;
  for (const l of leads) {
    if (out.has(l.id)) continue;
    const n = free.shift() ?? numbers[wrap++ % numbers.length];
    out.set(l.id, n);
  }
  return out;
}
