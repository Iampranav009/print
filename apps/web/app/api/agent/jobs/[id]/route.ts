import { getSupabase } from "@/lib/supabase";
import { resolveAgentToken } from "@/lib/agent-auth";
import { isValidUuid } from "@/lib/upload-security";
import { NextRequest } from "next/server";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const agent = await resolveAgentToken(req.headers.get("authorization"));
  if (!agent) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!isValidUuid(id)) {
    return Response.json({ error: "Invalid job ID" }, { status: 400 });
  }

  const supabase = getSupabase();
  const { data: job, error } = await supabase
    .from("print_jobs")
    .select("id, shop_id, status, updated_at")
    .eq("id", id)
    .maybeSingle();

  if (error || !job || job.shop_id !== agent.shopId) {
    return Response.json({ error: "Job not found" }, { status: 404 });
  }

  return Response.json(
    {
      id: job.id,
      status: job.status,
      updatedAt: job.updated_at,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
