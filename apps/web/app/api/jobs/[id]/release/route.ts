import { getSupabase } from "@/lib/supabase";
import { authorizeJobAccess } from "@/lib/jobs";
import { NextRequest } from "next/server";

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const access = await authorizeJobAccess(id, { shopOwnerOrAdminOnly: true });
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }

  const { job } = access;
  if (job.status !== "awaiting_release") {
    return Response.json(
      { error: `Cannot release job in status: ${job.status}` },
      { status: 400 }
    );
  }

  const supabase = getSupabase();
  const { data: updated, error: updateErr } = await supabase
    .from("print_jobs")
    .update({ status: "released", updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "awaiting_release")
    .select("id")
    .maybeSingle();

  if (updateErr) {
    return Response.json({ error: "Failed to release job" }, { status: 500 });
  }
  if (!updated) {
    return Response.json({ error: "Job status changed; refresh and retry" }, { status: 409 });
  }

  return Response.json({ ok: true });
}
