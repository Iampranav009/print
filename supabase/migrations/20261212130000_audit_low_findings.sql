-- Security audit 2026-12-12, low findings L5 and L6.

-- L6: data constraints.
alter table public.vendor_bank_details
  drop constraint if exists vendor_bank_details_pan_format,
  add constraint vendor_bank_details_pan_format check (pan is null or pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$');

alter table public.shops
  drop constraint if exists shops_payouts_held_by_fkey,
  add constraint shops_payouts_held_by_fkey foreign key (payouts_held_by) references auth.users(id) on delete set null;

-- L5: the shop owner may read their own shop row (RLS), but not the admin's hold notes.
-- Column grants replace the table-wide SELECT. A new shops column is NOT readable by signed-in
-- users until added here (the app reads shops with the service role, so this only limits direct API reads).
revoke select on public.shops from anon, authenticated;
grant select (
  id, name, location, owner_phone, status, commission_rate, created_at, virtual_mode, owner_id,
  latitude, longitude, google_place_id, contact_email, contact_phone, discovered_printers, discovered_at,
  sound_enabled, sound_language, sound_volume, kiosk_refresh_requested_at, cash_payments_enabled,
  default_payment_method, online_payments_enabled, plan, trial_started_at, trial_ends_at,
  plan_period_start, plan_period_end, payouts_on_hold, payouts_held_at
) on public.shops to authenticated;
