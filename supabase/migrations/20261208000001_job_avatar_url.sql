-- Profile photo shown next to the customer's first name on the public kiosk
-- print line. Only an https image URL from the sign-in provider is stored.
alter table public.print_jobs
  add column if not exists avatar_url text;
