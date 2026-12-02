-- SEC-03: Lock down direct authenticated client writes on vendor-sensitive tables.
-- All legitimate vendor writes go through Next.js API routes using the service-role key,
-- so authenticated JWT clients must only have SELECT access (where already permitted).

drop policy if exists "owner updates own shop" on public.shops;
drop policy if exists "owner upserts own bank details" on public.vendor_bank_details;
drop policy if exists "owner updates own bank details" on public.vendor_bank_details;
drop policy if exists "owner inserts own payouts" on public.payout_requests;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke insert, update, delete on public.shops from authenticated;
    revoke insert, update, delete on public.vendor_bank_details from authenticated;
    revoke insert, update, delete on public.payout_requests from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke insert, update, delete on public.shops from anon;
    revoke insert, update, delete on public.vendor_bank_details from anon;
    revoke insert, update, delete on public.payout_requests from anon;
  end if;
end $$;
