# Session summary: production hardening and vendor subscriptions (3 Dec 2026)

Read this first when resuming work. It records what was done, the decisions the owner made, what is NOT verified, and what is still open.

## Owner decisions (do not re-litigate)
- Auto-print right after payment (no release code).
- Login required for every job endpoint.
- Test mode (`virtual_mode`) is admin-only.
- Agent polling with backoff (no inbound connections).
- HIMMER commission is **0** for now. Payout accounting is gross: fee = floor(amount x shops.commission_rate), charged once.
- New vendors get a **7-day free trial** (no payment, no integration needed). After it: **Plus** ₹299 / 30 days, up to 2,000 paid print jobs; **Pro** ₹599 / 30 days, unlimited.
- Admin can extend / reduce / set trial end, start trial, change or cancel plan, and prepare WhatsApp / email / SMS reminders (links only, nothing is auto-sent).

## What was built or fixed
**Subscriptions** (`lib/plans.ts`, `lib/subscription*.ts`, `lib/subscription-webhook.ts`)
- Migration `supabase/migrations/20261205000000_vendor_subscriptions.sql` (shop plan/trial columns, `subscription_orders`, `subscription_events`, RLS on, no policies).
- Vendor API `app/api/vendor/subscription/**` (GET, start-trial, checkout); admin API `app/api/admin/subscriptions/**`.
- Cashfree order ids `sub_<shopId>_<ts>`; plan activates **only** from the signed webhook (amount and currency verified, idempotent, same-plan renewal extends, other plan starts now).
- UI: admin Subscriptions section, `/vendor/plans`, `PlanBanner`, pricing section on `/for-vendors`.
- Enforcement: `checkShopAcceptingJobs` is called from `app/api/jobs/route.ts` (403 `SHOP_SUBSCRIPTION_INACTIVE` / `SHOP_QUOTA_REACHED`) and `GET /api/shops/[shopId]` (`accepting_jobs`). Only active when `SUBSCRIPTION_ENFORCEMENT=on` (default off). Fails open if the subscription cannot be read.
- Marketing and legal copy (FAQ, calculator, llms.txt, partner terms/privacy) now says 0% commission plus trial and plans.

**Payments / money**
- `lib/payment-success.ts`: shared payment handler, duplicate and late payments refunded, amount/currency checked.
- Payout commission 0 and gross accounting (migration `20261204000000`).

**Customer app**
- Re-upload and retry once when the raw file was purged, double-tap guard, colour/collate/quality respect printer capabilities, kiosk broadcasts carry no file names or amounts, history page error states, page cap `MAX_TOTAL_PAGES = 1000`, report-only CSP header (`next.config.ts`; flip to enforcing by renaming the header key after watching console violations).

**Vendor and agent**
- Visibility-aware polling (`components/vendor/usePolling.ts`), pricing minimums (50 paise per page, ₹1 minimum charge), printer validation, UPI-only clears bank columns, error/retry states, agent re-pair restarts in-process, capability re-detect on printer change, reconcile checks server state before reporting `print_failed`.

**Platform**
- Upgraded to next 16.5.0 and pdfjs-dist 6.5.438 (with matching `public/pdf.worker.min.mjs`). Removed unused `HimmerLandingPage`, `ControlSection`, `LoadingSpinner`, `ToggleRow`, `framer-motion`, `canvas-confetti`.
- Lighthouse performance brought to 90 or more by dropping prefetch on login links and fixing the film animation.

## Verified at the end of the session
tsc 0 errors, lint 0 errors (2 intentional `no-location-assign` warnings), vitest 239 tests / 23 files, 6 PGlite SQL scripts (`scripts/test-*.mjs`), agent unittests 61, `next build` OK.

## NOT verified (needs real environment)
Real Supabase, Cashfree (including the `subscription_order_id` tag on live orders and webhook delivery), a real printer, pdf.js canvas rendering in a signed-in browser, the agent re-pair flow in a real tray app. All migrations, including 20261205000000, were applied to the live database by the owner after this session. The code paths that use them have still not run against live data.

## Owner to-do list
1. DONE (owner confirmed): all migrations applied, in order 20261202000000 … 20261205000000.
2. Redeploy with the new package-lock on Node 22.13 or newer. Rotate the Cashfree key. Set `NEXT_PUBLIC_APP_URL=https://www.himmer.in` in Vercel.
3. Replace the placeholder contact in `public/.well-known/security.txt`.
4. Rebuild the Windows installer EXEs. `apps/agent/build/` and `HIMMER-Setup.spec` are generated and not committed.
5. Enable Vercel firewall rate limits (the app has no rate limiting).
6. Set `SUBSCRIPTION_ENFORCEMENT=on` only when ready. Automatic WhatsApp / email / SMS reminders would need provider accounts.
7. Confirm assumptions: prices are ₹ (not $), and "prints" means paid print jobs, not pages.
8. Test the PDF preview after deploy.

## Still open
- No app-level rate limiting; LCP about 3.3 s.
- `source-map-js` advisory (build-time only).
- Per-page colour detection not implemented.
- Kiosk Realtime channel is not private, so anonymous subscribers could spoof display events.
- `VendorTopBar` title for the bank page should read "Payout details" (one-line rename).
- Orphaned `.layout.pdf` from unpaid jobs relies on the retention cron.
- If the PC is offline when the agent restarts, a pending `print_failed` is sent without a server check.
- Skipped on purpose: same-origin CSRF check on routes, webhook timestamp window, owner SELECT policy on `print_jobs`, `npm audit fix`.

## Working method notes
- Work was split across parallel subagents with strict file ownership; each wrote a report. Subagent reports are claims, so audit diffs and re-run the checks before trusting them.
- Never edit existing migrations; add new idempotent ones.
- `apps/web/AGENTS.md` warns that Next 16 differs from training data; read `node_modules/next/dist/docs` before changing framework code.
