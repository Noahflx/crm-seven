# crm-seven

A fast, keyboard-driven calling CRM that runs in your browser. Import a CSV of leads,
work through a call queue, log what happened with one keystroke, and let follow-ups and
retries schedule themselves. Your leads never leave your browser: there's no database to
run, and the only server code is login plus (optionally) Telnyx calling.

You don't need a phone provider to use it. Choose **From my own phone** in Settings and
the Call button opens a `tel:` link (phone app, FaceTime, Google Voice…) and logs the
attempt. If you add a [Telnyx](https://telnyx.com) account, you can call straight from the
browser, including 3-line parallel dialing.

## Features

**Calling**
- A queue that shows one lead at a time with its contact, email, local time, notes, tags
  and every CSV column.
- **Call** (`C`) for a single dial, or **Call 3 at once** (`X`) to ring the next three
  leads. The first person to answer is connected, and the other lines hang up and go back
  in the queue. "Keep dialing" starts the next batch automatically.
- Lines that ring out, are busy, or are dead are logged automatically. While on a call:
  Mute (`M`), Keypad (`K`), Hang up (`H` / `Esc`).
- Caller ID rotation across your Telnyx numbers.

**Tracking**
- Outcome buttons (keys `1`–`9`), defined by you. Each outcome can:
  - move the lead to a pipeline stage
  - ask for a number (deal value, units, seats…)
  - schedule a follow-up
  - retry on a cadence
  - take the lead out of the queue
- A **Pipeline** board with drag-and-drop stages, open and won totals, and stats for
  today and the last 7 days (dials, conversations, wins, value, follow-ups done, leads
  added).
- A lead drawer with editable fields, custom fields, tags and notes, plus a complete
  timeline of calls, outcomes, stage changes and follow-ups.
- Filters (industry, stage, tag, lead timezone) and sorting that apply on every tab.

**Follow-ups**
- Follow-ups can be calls, emails, texts, meetings or to-dos. They're grouped as
  Overdue / Today / Next 7 days / Later, with **Done**, **Snooze** and **Call now** on
  each one.
- When a call follow-up comes due, the lead jumps back to the top of the call queue.
- Retry cadence: "No answer" brings the lead back after the delays you set (for example
  4 hours, then 1 day, then 3 days) and stops after a maximum number of attempts.
- Outcome rules, for example: "Interested" means call back in 2 days at 9 AM, in your
  timezone.
- A badge shows how many follow-ups are overdue or due today. You can opt in to browser
  notifications when one comes due.

**Customization.** Everything is in **Settings**:
- **General:**
  - the app name
  - what you call a "company" and a "contact" (Patient, Property, Decision maker…)
  - the number you track per lead and whether it's money, a count or any number
  - currency
  - calling mode
  - tag suggestions
- **Call outcomes:** add, remove, reorder and rename outcomes, and set what each one does.
- **Pipeline stages:** your own stages, each marked open, won or lost.
- **Custom fields:** text, number, date, dropdown or link. These are filled from matching
  CSV columns on import.
- **Follow-up rules:** retry delays, maximum attempts and default follow-up time.
- **Templates:** start from *General sales*, *Appointment setting* or *Google Business
  Profiles*.
- **Sharing:** download your settings as a file for teammates. It contains no leads.

## Quick start (local)

Requirements: Node 20+.

```bash
git clone https://github.com/Noahflx/crm-seven.git
cd crm-seven
npm install
cp .env.example .env.local
```

Edit `.env.local`:

```bash
APP_PASSWORD="pick-a-password"        # what you type on the login page
AUTH_SECRET="$(openssl rand -hex 32)" # paste the output; signs the login cookie
# TELNYX_API_KEY=""                   # optional, only for in-browser calling
```

Then:

```bash
npm run dev    # http://localhost:4610
```

Sign in with your `APP_PASSWORD`. To try everything without real leads or a phone
account, open **http://localhost:4610/?practice=1**. Practice mode uses sample leads, a
simulated phone and separate storage.

## Deploy to Vercel

1. Fork this repo (or push your copy to your own GitHub).
2. On [vercel.com/new](https://vercel.com/new), import the repo. Vercel detects Next.js
   automatically.
3. Under **Environment Variables**, add `APP_PASSWORD` and `AUTH_SECRET`. Add
   `TELNYX_API_KEY` only if you want browser calling.
4. Deploy. Share the URL and password with your team.

Any host that runs Next.js 15 works (`npm run build && npm start`).

## Calling options

### From your own phone (no account needed)
Open Settings → General → **How calls are placed** → *From my own phone*. **Call** opens
your device's dialer, then you log the outcome as usual. Retries, follow-ups and the
pipeline all work the same way.

### In the browser with Telnyx
1. Create a Telnyx account, add a balance and buy at least one phone number.
2. Create an API key (Telnyx portal → Account → API Keys) and set it as `TELNYX_API_KEY`
   in `.env.local` or in Vercel. It's used only on the server and never sent to the
   browser.
3. In the app, open the phone chip in the header → **Phone setup**. It checks your
   balance, numbers and browser-calling setup.
4. Click **Set up calling**. It attaches an outbound voice profile and creates a
   `dialer-web` credential if they're missing. It never buys numbers or adds funds. To use
   an existing credential instead, set `TELNYX_TELEPHONY_CREDENTIAL_ID`.

You pay Telnyx directly for minutes and numbers. Check the calling-hours and consent rules
(TCPA and similar) that apply where you call.

## Importing leads

Go to **Leads → Import CSV**. Columns are matched by name:
- company/business
- contact/owner/first+last name
- phone
- email
- industry
- city/county
- website
- maps link
- reviews and rating
- timezone
- tags
- stage
- value
- any custom field label

Every other column is kept and shown under Details. Duplicate phone numbers are skipped.

## Your data

- Leads, settings and history live in your browser's IndexedDB and localStorage. Nothing
  is stored on the server.
- Use **Backup** (Leads tab) regularly. It downloads one JSON file with leads and
  settings. **Restore** loads it on another computer or browser.
- Clearing site data in your browser deletes your leads. Back up first.
- Only one tab runs the dialer at a time.

## Development

```bash
npm test           # queue, follow-ups, settings, CSV and 3-line dial logic
npm run typecheck
npm run build      # if your shell exports TURBOPACK=1: env -u TURBOPACK npm run build
```

Code map:
- `lib/settings.ts`: settings model and templates
- `lib/queue.ts`: outcomes, follow-ups, cadence, stats
- `lib/phoneline.ts`: call engine
- `components/`: UI
- `app/api/`: login and Telnyx endpoints

## License

MIT
