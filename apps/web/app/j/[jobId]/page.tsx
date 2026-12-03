import { redirect } from "next/navigation";
import { createClient as createServerSupabase } from "@/lib/supabase/server";
import { safeAuthNext } from "@/lib/auth-navigation";
import { JobTrackerClient } from "./JobTrackerClient";

export default async function JobPage({
  params,
}: {
  params: Promise<{ jobId: string }>;
}) {
  const { jobId } = await params;
  const authed = await createServerSupabase();
  const {
    data: { user },
  } = await authed.auth.getUser();

  if (!user) {
    const safeNext = safeAuthNext(`/j/${jobId}`, "/app/print");
    redirect(`/login?next=${encodeURIComponent(safeNext)}`);
  }

  return <JobTrackerClient jobId={jobId} />;
}
