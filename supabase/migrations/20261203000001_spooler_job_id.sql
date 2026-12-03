-- Store optional OS spooler job ID reported by the print agent.
alter table public.print_jobs
  add column if not exists spooler_job_id text;
