-- Signed-out (anon) and signed-in (authenticated) users never need to empty a table.
-- TRUNCATE ignores row level security, so remove Supabase's default grant on every public table.
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('revoke truncate on public.%I from anon, authenticated', t.tablename);
  end loop;
end $$;

-- Tables created later by migrations (run as this role) start without it too.
alter default privileges in schema public revoke truncate on tables from anon, authenticated;
