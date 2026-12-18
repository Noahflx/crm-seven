// Practice-mode leads. The last digit of each number picks what the simulated
// phone does (see SimCall in phoneline.ts), so a full session exercises every path.
import { blankLead } from "./queue";
import { normalizeSettings, type Settings } from "./settings";
import type { Lead } from "./types";

const ROWS: [string, string, string, string, string, string][] = [
  ["Bayline Garage Doors", "Marco Diaz", "(206) 555-0101", "Garage doors", "Seattle, WA", "America/Los_Angeles"],
  ["Summit Water Restoration", "Priya Natarajan", "(303) 555-0142", "Water restoration", "Denver, CO", "America/Denver"],
  ["Redwood Rooter & Plumbing", "Dale Okafor", "(503) 555-0122", "Plumbing", "Portland, OR", "America/Los_Angeles"],
  ["Lakeside Tree Care", "Hannah Yee", "(312) 555-0133", "Tree removal", "Chicago, IL", "America/Chicago"],
  ["Pinecrest Pest Pros", "Luis Ortega", "(512) 555-0174", "Pest control", "Austin, TX", "America/Chicago"],
  ["Tri-County HVAC", "Steve Kowalski", "(614) 555-0156", "HVAC", "Columbus, OH", "America/New_York"],
  ["Keystone Foundation Repair", "Ana Ruiz", "(602) 555-0167", "Foundation repair", "Phoenix, AZ", "America/Phoenix"],
  ["Clearview Mold Remediation", "Ben Carter", "(404) 555-0118", "Mold remediation", "Atlanta, GA", "America/New_York"],
  ["Delta Electric Co.", "Rosa Martin", "(504) 555-0109", "Electrical", "New Orleans, LA", "America/Chicago"],
  ["Coastline Roofing", "Tom Nguyen", "(619) 555-0187", "Roofing", "San Diego, CA", "America/Los_Angeles"],
  ["Hometown Door Doctor", "Kevin Lam", "(615) 555-0190", "Garage doors", "Nashville, TN", "America/Chicago"],
  ["Harbor Dry-Out", "Julia Fox", "(617) 555-0144", "Water restoration", "Boston, MA", "America/New_York"],
  ["Sunset Plumbing", "Omar Haddad", "(702) 555-0171", "Plumbing", "Las Vegas, NV", "America/Los_Angeles"],
  ["Valley Comfort Air", "Grace Kim", "(801) 555-0125", "HVAC", "Salt Lake City, UT", "America/Denver"],
];

export function sampleLeads(now = Date.now(), settings: Settings = normalizeSettings(null)): Lead[] {
  return ROWS.map(([business, owner, phone, industry, area, timeZone], i) => {
    const d = phone.replace(/\D/g, "");
    return blankLead(settings, now, {
      business, owner, phone, e164: `+1${d}`, industry, area, timeZone,
      email: `${owner.split(" ")[0].toLowerCase()}@example.com`,
      reviews: String(12 + ((i * 37) % 180)), rating: (4.5 + ((i * 3) % 5) / 10).toFixed(1),
      extra: { Note: "Practice lead — not a real business" }, tags: i % 4 === 0 ? ["hot"] : [], source: "practice",
      queueAt: now + i,
    });
  });
}
