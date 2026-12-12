-- Signed-out and signed-in roles never need to empty the shops table. TRUNCATE bypasses RLS,
-- so remove the Supabase default grant (the data API cannot issue it, but SQL functions could).
revoke truncate on public.shops from anon, authenticated;
