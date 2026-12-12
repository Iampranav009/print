-- Security audit hardening (2026-12-12):
-- 1. Restrict manual payout eligibility to completed ('printed') jobs so in-flight
--    jobs that later fail and refund cannot be withdrawn before print completion.
-- 2. Lock vendor_bank_details FOR SHARE, normalize empty split_vendor_id, validate
--    p_requested_by, and set search_path = public, pg_temp.
-- 3. Move admin payout approval/payment transitions into a locked SECURITY DEFINER RPC
--    so payouts_on_hold, bank verification, and available balance are re-verified atomically.

create or replace function public.create_vendor_payout_request(
  p_shop_id uuid,
  p_requested_by uuid,
  p_amount_paise bigint,
  p_note text default null
)
returns public.payout_requests
language plpgsql
security definer
set search_path = public, pg_temp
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
  if p_requested_by is null then
    raise exception 'INVALID_REQUESTER' using errcode = 'P0001';
  end if;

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
  where shop_id = p_shop_id
  for share;

  if not found then
    raise exception 'BANK_NOT_FOUND' using errcode = 'P0001';
  end if;

  if v_bank_verified is distinct from true then
    raise exception 'BANK_NOT_VERIFIED' using errcode = 'P0001';
  end if;

  -- Only printed, non-virtual, non-split online jobs can be withdrawn manually.
  select coalesce(sum(price_paise), 0)::bigint
  into v_online_collection
  from public.print_jobs
  where shop_id = p_shop_id
    and coalesce(is_virtual, false) = false
    and nullif(btrim(split_vendor_id), '') is null
    and status = 'printed'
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

create or replace function public.process_vendor_payout_request(
  p_request_id uuid,
  p_status text,
  p_processed_by uuid,
  p_admin_note text default null
)
returns public.payout_requests
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_existing public.payout_requests;
  v_virtual_mode boolean;
  v_on_hold boolean;
  v_bank_verified boolean;
  v_online_collection bigint;
  v_total_active bigint;
  v_updated public.payout_requests;
begin
  if p_processed_by is null then
    raise exception 'INVALID_PROCESSOR' using errcode = 'P0001';
  end if;

  if p_status not in ('approved', 'rejected', 'paid') then
    raise exception 'INVALID_STATUS' using errcode = 'P0001';
  end if;

  select *
  into v_existing
  from public.payout_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'PAYOUT_NOT_FOUND' using errcode = 'P0001';
  end if;

  if not (
    (v_existing.status = 'pending' and p_status in ('approved', 'rejected'))
    or (v_existing.status = 'approved' and p_status in ('paid', 'rejected'))
  ) then
    raise exception 'INVALID_TRANSITION:%', v_existing.status using errcode = 'P0001';
  end if;

  if p_status <> 'rejected' then
    select virtual_mode, payouts_on_hold
    into v_virtual_mode, v_on_hold
    from public.shops
    where id = v_existing.shop_id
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

    select verified
    into v_bank_verified
    from public.vendor_bank_details
    where shop_id = v_existing.shop_id
    for share;

    if not found or v_bank_verified is distinct from true then
      raise exception 'BANK_NOT_VERIFIED' using errcode = 'P0001';
    end if;

    select coalesce(sum(price_paise), 0)::bigint
    into v_online_collection
    from public.print_jobs
    where shop_id = v_existing.shop_id
      and coalesce(is_virtual, false) = false
      and nullif(btrim(split_vendor_id), '') is null
      and status = 'printed'
      and coalesce(payment_method, 'online') <> 'cash';

    select coalesce(sum(amount_paise), 0)::bigint
    into v_total_active
    from public.payout_requests
    where shop_id = v_existing.shop_id
      and status in ('pending', 'approved', 'paid');

    if v_total_active > greatest(0::bigint, v_online_collection) then
      raise exception 'INSUFFICIENT_BALANCE' using errcode = 'P0001';
    end if;
  end if;

  update public.payout_requests
  set
    status = p_status,
    admin_note = nullif(btrim(p_admin_note), ''),
    processed_by = p_processed_by,
    processed_at = now()
  where id = p_request_id
  returning * into v_updated;

  return v_updated;
end;
$$;

revoke all on function public.create_vendor_payout_request(uuid, uuid, bigint, text) from public;
revoke all on function public.process_vendor_payout_request(uuid, text, uuid, text) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.create_vendor_payout_request(uuid, uuid, bigint, text) from anon;
    revoke all on function public.process_vendor_payout_request(uuid, text, uuid, text) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on function public.create_vendor_payout_request(uuid, uuid, bigint, text) from authenticated;
    revoke all on function public.process_vendor_payout_request(uuid, text, uuid, text) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.create_vendor_payout_request(uuid, uuid, bigint, text) to service_role;
    grant execute on function public.process_vendor_payout_request(uuid, text, uuid, text) to service_role;
  end if;
end $$;
