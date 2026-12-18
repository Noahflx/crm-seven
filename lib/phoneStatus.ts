// What /api/phone/status reports (shared by the server route and the setup panel).

export type PhoneIssue = {
  code: "no_key" | "bad_key" | "balance" | "no_numbers" | "no_connection" | "no_outbound" | "no_credential" | "error";
  text: string;
  fixable: boolean; // the "Set up calling" button can fix it
};

export type PhoneStatus = {
  configured: boolean;
  balance: number | null;
  currency: string;
  numbers: { e164: string; status: string }[];
  connection: { id: string; name: string; outbound: boolean } | null;
  credential: { id: string; name: string } | null;
  issues: PhoneIssue[];
  canConnect: boolean; // a WebRTC token can be minted
  dailyLimit?: number | null;
  callbacks?: { ready: boolean; routed: number; total: number };
};
