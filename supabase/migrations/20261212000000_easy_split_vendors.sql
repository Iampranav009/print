-- Cashfree Easy Split: each shop is a Cashfree vendor and online orders are split 100% to it,
-- so Cashfree settles straight to the shop's bank/UPI. Shops whose vendor is not ACTIVE (or that
-- an admin put on hold) keep the old path: money stays with HIMMER and is paid via payout_requests.

alter table public.vendor_bank_details
  add column if not exists pan text,
  add column if not exists cashfree_vendor_id text unique,
  add column if not exists cashfree_status text,
  add column if not exists cashfree_status_reason text,
  add column if not exists cashfree_synced_at timestamptz;

-- Set from the signed payment webhook's order_tags: non-null means Cashfree settles this job's money.
alter table public.print_jobs
  add column if not exists split_vendor_id text;

alter table public.shops
  add column if not exists payouts_on_hold boolean not null default false,
  add column if not exists payouts_hold_reason text,
  add column if not exists payouts_held_at timestamptz,
  add column if not exists payouts_held_by uuid;

create or replace function public.create_vendor_payout_request(
  p_shop_id uuid,
  p_requested_by uuid,
  p_amount_paise bigint,
  p_note text default null
)
returns public.payout_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_virtual_mode boolean;
  v_on_hold boolean;
  v_commission_rate numeric;
  v_bank_verified boolean;
  v_online_collection bigint;
  v_lifetime_available bigint;
  v_already_requested bigint;
  v_available bigint;
  v_req_fee bigint;
  v_net_payout bigint;
  v_row public.payout_requests;
begin
  if p_amount_paise is null or p_amount_paise <= 0 then
    raise exception 'INVALID_AMOUNT' using errcode = 'P0001';
  end if;

  -- Lock the shop row so concurrent requests for the same shop serialize.
  select virtual_mode, payouts_on_hold, coalesce(commission_rate, 0)
  into v_virtual_mode, v_on_hold, v_commission_rate
  from public.shops
  where id = p_shop_id
  for update;

  if not found then
    raise exception 'SHOP_NOT_FOUND' using errcode = 'P0001';
  end if;

  if v_virtual_mode is true then
    raise exception 'VIRTUAL_MODE_BLOCKED' using errcode = 'P0001';
  end if;

  if v_on_hold is true then
    raise exception 'PAYOUTS_ON_HOLD' using errcode = 'P0001';
  end if;

  v_commission_rate := least(1::numeric, greatest(0::numeric, coalesce(v_commission_rate, 0)));

  select verified
  into v_bank_verified
  from public.vendor_bank_details
  where shop_id = p_shop_id;

  if not found then
    raise exception 'BANK_NOT_FOUND' using errcode = 'P0001';
  end if;

  if v_bank_verified is distinct from true then
    raise exception 'BANK_NOT_VERIFIED' using errcode = 'P0001';
  end if;

  -- Jobs split to the vendor are settled by Cashfree; counting them here would pay twice.
  select coalesce(sum(price_paise), 0)::bigint
  into v_online_collection
  from public.print_jobs
  where shop_id = p_shop_id
    and coalesce(is_virtual, false) = false
    and split_vendor_id is null
    and status in ('paid', 'dispatched', 'printing', 'awaiting_release', 'released', 'printed')
    and coalesce(payment_method, 'online') <> 'cash';

  v_lifetime_available := greatest(0::bigint, v_online_collection);

  select coalesce(sum(amount_paise), 0)::bigint
  into v_already_requested
  from public.payout_requests
  where shop_id = p_shop_id
    and status in ('pending', 'approved', 'paid');

  v_available := greatest(0::bigint, v_lifetime_available - v_already_requested);

  if p_amount_paise > v_available then
    raise exception 'INSUFFICIENT_BALANCE:%', v_available using errcode = 'P0001';
  end if;

  v_req_fee := floor(p_amount_paise::numeric * v_commission_rate)::bigint;
  v_net_payout := p_amount_paise - v_req_fee;

  insert into public.payout_requests (
    shop_id, requested_by, amount_paise, platform_fee_paise, net_payout_paise, note, status
  )
  values (
    p_shop_id, p_requested_by, p_amount_paise, v_req_fee, v_net_payout, nullif(btrim(p_note), ''), 'pending'
  )
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.create_vendor_payout_request(uuid, uuid, bigint, text) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.create_vendor_payout_request(uuid, uuid, bigint, text) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on function public.create_vendor_payout_request(uuid, uuid, bigint, text) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.create_vendor_payout_request(uuid, uuid, bigint, text) to service_role;
  end if;
end $$;
