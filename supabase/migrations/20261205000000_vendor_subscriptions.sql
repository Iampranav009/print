-- Vendor subscriptions (7-day trial, Plus, Pro). Idempotent. Existing shops keep
-- plan='none' and trial_started_at null, so live shops are untouched and can redeem the trial.
-- Service-role only: RLS enabled on the new tables with NO policies (same as agents).

alter table public.shops
  add column if not exists plan text not null default 'none',
  add column if not exists trial_started_at timestamptz,
  add column if not exists trial_ends_at timestamptz,
  add column if not exists plan_period_start timestamptz,
  add column if not exists plan_period_end timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'shops_plan_check') then
    alter table public.shops
      add constraint shops_plan_check check (plan in ('none', 'plus', 'pro'));
  end if;
end $$;

create table if not exists public.subscription_orders (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  plan text not null check (plan in ('plus', 'pro')),
  amount_paise integer not null check (amount_paise > 0),
  cf_order_id text unique,
  status text not null default 'pending' check (status in ('pending', 'paid', 'failed')),
  period_days integer not null default 30 check (period_days > 0),
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

create index if not exists idx_subscription_orders_shop on public.subscription_orders (shop_id, created_at desc);

create table if not exists public.subscription_events (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  kind text not null,
  actor uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_subscription_events_shop on public.subscription_events (shop_id, created_at desc);

alter table public.subscription_orders enable row level security;
alter table public.subscription_events enable row level security;
