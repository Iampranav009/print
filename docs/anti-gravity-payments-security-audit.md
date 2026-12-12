# Anti-Gravity: multi-agent security audit of payments and vendor settlement

Paste everything below the line into Anti-Gravity's multi-agent / swarm command, run from the repository root.

---

You are a swarm of security auditors working on the HIMMER print platform (Next.js App Router in `apps/web`, Supabase Postgres in `supabase/migrations`, Cashfree Payments). Read `AGENTS.md` first: its invariants are rules, not suggestions. Split the work across agents as listed, then have one lead agent merge findings, remove duplicates, and fix the confirmed ones.

Scope: the Cashfree Easy Split multi-vendor settlement and the admin payouts area. Do not change the UI design or the architecture; fix only real defects with the smallest change, and add a test for each fix.

## Agents and what each must check

1. **Webhook agent** — `app/api/webhooks/cashfree/route.ts`, `lib/cashfree.ts` (`verifyWebhookSignature`), `lib/payment-success.ts`.
   - Signature check runs before any parsing or DB write, for every event type including `VENDOR_STATUS_UPDATE`.
   - Replay: is `x-webhook-timestamp` age checked? Can an old signed event be replayed to flip a job or a vendor status?
   - `split_vendor_id` is taken from `order.order_tags`; confirm it can only come from an order we created (tags are set server-side in `createOrder`).
   - Dispatch still happens only on a verified `PAYMENT_SUCCESS_WEBHOOK` with amount + currency checked.

2. **Split and money agent** — `lib/cashfree.ts` (`createOrder`, `createRefund`, `buildVendorBody`, `upsertVendor`, `setVendorActive`), `lib/vendor-settlement.ts`, `app/api/jobs/route.ts`, `app/api/jobs/[id]/pay/route.ts`.
   - The split amount always equals the locked job price; no client input reaches `order_splits` or the vendor id.
   - A shop on hold, in virtual mode, or whose vendor is not `ACTIVE` never gets a split.
   - Refunds of split orders use `refund_splits` so the vendor's share, not HIMMER's balance, is reversed.
   - Double payout: a job settled by Cashfree (`print_jobs.split_vendor_id` not null) must never count toward manual payouts. Check `create_vendor_payout_request` in `supabase/migrations/20261212000000_easy_split_vendors.sql` and `lib/payout-balance.ts`.

3. **Access-control agent** — every route under `app/api/admin/**`, `app/api/vendor/bank`, `app/api/vendor/payouts`, `app/api/vendor/wallet`.
   - Each admin route calls `requireAdmin()` before any read or write; each vendor route only touches the caller's own shop.
   - Validate all query/body input (UUIDs, dates, enums, page numbers). Look for IDOR on `shopId`.
   - Hold/resume (`app/api/admin/vendors/[shopId]/payouts`) cannot be triggered by a vendor and is honoured by `jobs/pay`, `jobs` create, the payout RPC and the admin payouts PATCH.

4. **Data-exposure agent** — `vendor_bank_details` (account number, IFSC, UPI, PAN), RLS in `supabase/migrations/0012_vendor_bank_details.sql` and `20261202000000_lock_vendor_rls.sql`.
   - Authenticated clients cannot write bank rows or set `verified`/`cashfree_status` themselves.
   - Admin responses mask PAN and account numbers where the full value is not needed; nothing sensitive is written to logs (`console.error` payloads, Cashfree error messages stored in `cashfree_status_reason`).
   - Shops RLS: is `payouts_hold_reason` visible to anyone other than the shop owner and admins?

5. **Database agent** — the new migration and the payout RPC.
   - `security definer` functions set `search_path`, revoke from `anon`/`authenticated`.
   - Concurrency: the shop row lock still serialises payout requests; hold check happens under the lock.

## Output

- A findings table: severity (critical/high/medium/low), file:line, what an attacker or bug does, fix.
- Apply fixes for critical and high findings, each with a test (`apps/web/__tests__`, Vitest). Run `npm test` and `npx tsc --noEmit` in `apps/web`; both must pass.
- List what you did not fix and why.
