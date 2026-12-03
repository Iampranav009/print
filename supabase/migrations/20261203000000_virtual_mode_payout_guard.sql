-- SEC-10: Block payout accrual and payout requests while virtual_mode is true,
-- and mark jobs created in virtual_mode so test revenue never converts to payouts.

alter table public.print_jobs
  add column if not exists is_virtual boolean not null default false;

update public.print_jobs pj
set is_virtual = true
from public.shops s
where pj.shop_id = s.id
  and s.virtual_mode = true
  and pj.is_virtual = false;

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
  v_bank_verified boolean;
  v_online_collection bigint;
  v_total_platform_fee bigint;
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
  select virtual_mode
  into v_virtual_mode
  from public.shops
  where id = p_shop_id
  for update;

  if not found then
    raise exception 'SHOP_NOT_FOUND' using errcode = 'P0001';
  end if;

  if v_virtual_mode is true then
    raise exception 'VIRTUAL_MODE_BLOCKED' using errcode = 'P0001';
  end if;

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

  v_total_platform_fee := (v_online_collection * 200) / 10000;
  v_lifetime_available := greatest(0::bigint, v_online_collection - v_total_platform_fee);

  select coalesce(sum(net_payout_paise), 0)::bigint
  into v_already_requested
  from public.payout_requests
  where shop_id = p_shop_id
    and status in ('pending', 'approved', 'paid');

  v_available := greatest(0::bigint, v_lifetime_available - v_already_requested);

  if p_amount_paise > v_available then
    raise exception 'INSUFFICIENT_BALANCE:%', v_available using errcode = 'P0001';
  end if;

  v_req_fee := (p_amount_paise * 200) / 10000;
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
