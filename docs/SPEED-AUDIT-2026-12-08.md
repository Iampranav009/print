# Print flow speed audit (8 Dec 2026)

Flow: scan QR -> upload PDF -> options and price -> pay -> agent prints.

## Measured
- `GET https://himmer.in/api/health` (2 Supabase calls): 1.1 to 1.5 s, three runs.
- `x-vercel-id: bom1::iad1::...` -> edge in Mumbai, **functions run in Washington DC (iad1)**. `vercel.json` has no `regions`.
- Supabase project `print-software` is in **ap-northeast-2 (Seoul)**. Users, shops and Cashfree are in India.
- So every database or storage call crosses US <-> Seoul, roughly 0.2 to 0.3 s each.

## Where the time goes (code read, not profiled end to end)
1. Upload: merge (client) -> parse PDF again (client) -> POST /api/uploads (auth + signed URL) -> upload bytes -> POST /api/uploads/page-count (auth, downloads the whole file again, parses it again). The client already knows the page count.
2. Price: POST /api/price-preview on every option change, although the shop route already returns the pricing and `computePrice` is a pure function.
3. Pay tap, POST /api/jobs: about 15 awaits in series (auth, shop, subscription, pricing, printer, download raw file, parse, rewrite the layout PDF, upload it, insert job, delete raw, create Cashfree order, update job, upsert payment).
4. After payment: webhook handler (about 14 awaits) -> agent polls every 3 s (two requests per tick: cash-jobs and jobs/next) -> signed URL download -> status posts -> SumatraPDF. Customer tracker polls every 4 s.

## Ranked fixes
1. Region (no code): functions to the database region, ideally move Supabase to ap-south-1 (Mumbai) and set `"regions": ["bom1"]` in `vercel.json`. Quick version: `"regions": ["icn1"]` next to the current DB. Expect most API calls 3 to 5 times faster.
2. Skip the server page-count call; use the client count, the server re-checks at job creation.
3. Price locally with `computePrice` and the pricing already loaded; server stays authoritative at job creation.
4. /api/jobs: run the independent lookups in parallel; skip the layout rewrite and re-upload when options are default; move raw-file deletion and cleanup to `after()`; create the Cashfree order in parallel with the DB insert using a pre-generated job id.
5. Agent wake-up: broadcast on payment (Realtime, already used for the kiosk) so the agent polls immediately; keep polling as fallback at 5 to 10 s; merge cash-jobs into the jobs/next call.
6. Tracker: poll every 2 s for the first minute after payment.

## Not measured
Authenticated end-to-end timings with a real PDF and payment, and SumatraPDF print time.
