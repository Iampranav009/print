-- V-01 + V-02: Single-deduction gross payout accounting driven by shops.commission_rate.
-- HIMMER commission is 0 by default; Cashfree gateway fees are absorbed by HIMMER.

alter table public.shops
  alter column commission_rate set default 0;

update public.shops
set commission_rate = 0
where commission_rate is distinct from 0;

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
  select virtual_mode, coalesce(commission_rate, 0)
  into v_virtual_mode, v_commission_rate
  from public.shops
  where id = p_shop_id
  for update;

  if not found then
    raise exception 'SHOP_NOT_FOUND' using errcode = 'P0001';
  end if;

  if v_virtual_mode is true then
    raise exception 'VIRTUAL_MODE_BLOCKED' using errcode = 'P0001';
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

  select coalesce(sum(price_paise), 0)::bigint
  into v_online_collection
  from public.print_jobs
  where shop_id = p_shop_id
    and coalesce(is_virtual, false) = false
    and status in ('paid', 'dispatched', 'printing', 'awaiting_release', 'released', 'printed')
    and coalesce(payment_method, 'online') <> 'cash';

  -- Gross accounting: lifetime_available equals gross online collection;
  -- already_requested sums gross amount_paise; fee is deducted once at request time.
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
    shop_id,
    requested_by,
    amount_paise,
    platform_fee_paise,
    net_payout_paise,
    note,
    status
  )
  values (
    p_shop_id,
    p_requested_by,
    p_amount_paise,
    v_req_fee,
    v_net_payout,
    nullif(btrim(p_note), ''),
    'pending'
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
