-- The desktop app reports its version and build (windows | win7 | linux) with each heartbeat,
-- so the vendor dashboard can tell a shop when a newer app has been released.
alter table public.agents
  add column if not exists agent_version text,
  add column if not exists agent_variant text;
