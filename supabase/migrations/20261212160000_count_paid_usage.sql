-- Paid print-job counts for many shops in one query, each from its own period start.
-- Replaces one count query per shop on the admin Subscriptions list.
create or replace function public.count_paid_usage(
  p_shop_ids uuid[],
  p_since timestamptz[],
  p_statuses text[]
) returns table (shop_id uuid, used bigint)
language sql
stable
set search_path = ''
as $$
  select s.shop_id, count(j.id)
  from unnest(p_shop_ids, p_since) as s(shop_id, since)
  left join public.print_jobs j
    on j.shop_id = s.shop_id
   and j.created_at >= s.since
   and j.status::text = any (p_statuses)
  group by s.shop_id;
$$;

revoke all on function public.count_paid_usage(uuid[], timestamptz[], text[]) from public, anon, authenticated;
grant execute on function public.count_paid_usage(uuid[], timestamptz[], text[]) to service_role;
