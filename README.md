# Lead desk · L&R Renewables

Tracks leads from first enquiry to deal: queues, calls, callbacks, sales visits, rep rotas, reports and ad spend.

A lead marked **In house** (`work.inHouse`) is worked on by the office. It keeps its normal status but shows only in the In house queue until it is a deal or dead. Booking it with a rep takes it back out, and its sale can be recorded without a rep.
It began as a single-browser trial built in ChatGPT. This version has logins and one shared database.

## How it is built

Plain HTML, CSS and JavaScript on Vercel with no build step, and Supabase for logins and data. Same approach as the Vans hub.

| File | What it does |
| --- | --- |
| `app.js` | Screens and forms |
| `model.js` | The rules: bookings, clashes, reports, validation. No browser code, so it is tested on its own |
| `store.js` | Keeps the browser in step with the database |
| `migrations/` | Database setup, in order |
| `supabase/functions/staff` | Lets an admin add, reset and remove logins |
| `supabase/functions/intake` | Receives leads from the Google Sheet |
| `sheet/send-to-lead-desk.gs` | The script that goes in the Google Sheet |

**Saving.** Every save carries the revision the browser last saw. If somebody else saved first, the database refuses it, the browser
fetches the newer data and applies the edit again. That is what stops two people booking the same rep at the same time.

**Sheet leads** are only ever added. A lead the app already has is ignored, so changes made in the app are never overwritten, and
later edits in the sheet do not reach the app. They can lack a postcode, visit time, rep or sale date (`work.imported`).

## Setting up

1. Run `migrations/0001_init.sql` on a new Supabase project. Turn off public sign-ups.
2. Create the first login in Supabase Auth, then `insert into staff (email, name, role) values ('…', '…', 'admin')`.
   Set Site URL and the redirect list in Supabase Auth to the live address, so emailed links open the app.
3. Deploy both edge functions with JWT verification off (each checks its caller itself). `intake` needs the key fingerprint from step 5.
4. The live project's public URL and key are the defaults in `api/config.js`. To use another project, set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in Vercel.
5. Add the sheet script (its own Apps Script project, not the tracker's) and follow the note at the top of it. It makes its own key; only the key's SHA-256 fingerprint goes in `intake/index.ts`, so the key itself is never copied anywhere.

## Tests

`npm test`. Never put real customer details in this repository.

## Installation year and list filters

The **Installed** column is worked out from the customer's form answer or enquiry each time it is shown (`installed` in `model.js`), so new leads need nothing extra. Forms often give a range, such as "After 2020", which is shown as given. A year typed by staff is saved on the lead as `work.installed` and wins; an empty one means "show nothing". The date and year filters only choose which rows are listed.
