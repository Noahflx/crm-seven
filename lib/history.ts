// Human-readable lines for a lead's timeline. Shared by the call screen and the
// lead drawer.

import { mmss } from "./format";
import { when } from "./format";
import { prettyPhone } from "./phone";
import { formatValue, outcomeLabel, stageLabel, type Settings } from "./settings";
import { followUpKindLabel, type HistoryEntry } from "./types";

export function historyText(h: HistoryEntry, settings: Settings, clockZone: string, now = Date.now()): string {
  switch (h.kind) {
    case "call": {
      const how = h.mode === "triple" ? "3-line dial" : h.mode === "manual" ? "Called from your phone" : "Call";
      if (h.result === "manual") return how;
      const r = h.result === "answered" ? `connected${h.secs != null ? ` ${mmss(h.secs)}` : ""}` : h.result;
      return `${how} — ${r}${h.from ? ` · from ${prettyPhone(h.from)}` : ""}`;
    }
    case "outcome": {
      const label = outcomeLabel(settings, h.outcome, h.label);
      const value = h.value ?? h.profiles;
      const parts = [label];
      if (value != null) parts.push(`${settings.valueLabel}: ${formatValue(settings, value)}`);
      if (h.callbackAt) parts.push(`call again ${when(h.callbackAt, now, clockZone)}`);
      return parts.join(" — ") + (h.auto ? " (auto)" : "");
    }
    case "requeue": return `Back in queue — ${h.why}`;
    case "note": return `Note: ${h.text}`;
    case "stage": return `Stage: ${stageLabel(settings, h.from)} → ${stageLabel(settings, h.to)}`;
    case "activity": return `${followUpKindLabel(h.activity)} logged: ${h.text}`;
    case "followup": {
      const k = followUpKindLabel(h.followUp);
      const note = h.note ? ` (${h.note})` : "";
      if (h.action === "added") return `${k} follow-up set for ${when(h.due, now, clockZone)}${note}${h.auto ? " — automatic" : ""}`;
      if (h.action === "done") return `${k} follow-up done${note}`;
      if (h.action === "snoozed") return `${k} follow-up moved to ${when(h.due, now, clockZone)}`;
      return `${k} follow-up removed`;
    }
  }
}
