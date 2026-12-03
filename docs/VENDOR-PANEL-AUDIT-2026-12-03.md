# Vendor panel audit (3 Dec 2026)

Tested in the browser against the live Supabase project as the vendor "purvesh kaka" (desktop 1280 wide and mobile 375 wide).

## Why the dashboard looked empty
The shop has **0 print jobs** in the database (other shops have 114). Overview, Analytics and Wallet correctly show zeros. The APIs return 200 with valid data, so nothing failed to load.

## Page results
| Page | Result |
|---|---|
| Overview | OK. Stats, print queue, recent jobs, QR (poster download, kiosk view), bank status all render. |
| Analytics | OK. Tiles, periods, chart render. Fixed a 3px horizontal overflow on mobile (button row now wraps). |
| Wallet | Renders, but shows **"After 10.00% platform fee"** (see critical finding). |
| Plan | OK. Trial started, 7 days left, second start returns 409. |
| Shop | OK. Location tab works; this shop has no GPS pin yet, so it will not appear on the nearby map. |
| Printer | Fixed (see below). |
| Payout details | Works. Title said "Bank Details"; now "Payout details". Form now centred. |
| Profile | Works. Form now centred. |
| Agent download | Rebuilt on the same shared card. |

## Critical finding
Migration `20261204000000_payout_commission_rate.sql` is **not applied** on the live database: every shop still has `commission_rate = 0.10`, the column default is 0.10, and `create_vendor_payout_request` does not use the rate. Vendors see a 10% fee although the owner decision is 0%, and the old payout function may deduct the fee differently from the gross accounting the app now assumes. Apply it (it is idempotent) before any payout is requested.
The other migrations are present (subscription columns and tables exist).

## Fixes made
- New shared `components/vendor/ConnectAppCard.tsx`: prominent "Connect your shop PC" card at the top of the Printer page with Download for Windows 10/11 and Windows 7 buttons, a "Get my connection link" button with copy, a live "Waiting for the app" badge, and the printer step. It collapses to a green "HIMMER app is connected" line once the app is online. Download files and link creation were checked.
- `/vendor/agent-download` now uses the same card and polls connection status.
- Removed the tiny "Download / connect app" text link.
- Request storm: the Overview made about 15 `/api/vendor/printer` calls in 24 s (two widgets polling every 5 s, never paused). Now one shared request (`components/vendor/printer-feed.ts`), visibility-aware, 2 calls in 24 s.
- Analytics mobile overflow, Payout details title, centred Bank and Profile forms.
- Tests: `__tests__/fix10-vendor-printer.test.ts`.

## Not verified / open
- A real shop PC connecting through the link (needs the Windows app).
- The QR "Download A4 Poster" button output was not opened.
- QR links use `NEXT_PUBLIC_APP_URL`; it is currently `http://localhost:3000` in `apps/web/.env.local` for testing, so QR codes point at localhost until it is changed back.
- Danger zone card on Shop is intentionally faded (low contrast).
