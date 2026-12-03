// POST /api/agent/announcements/ack
// Marks a list of print_job IDs as having been announced, so the agent
// does not replay the same sound on the next poll cycle.

import { getSupabase } from "@/lib/supabase";
import { resolveAgentToken } from "@/lib/agent-auth";
import { isValidUuid, safeParseJson } from "@/lib/upload-security";
import { NextRequest } from "next/server";

export async function POST(req: NextRequest) {
  const agent = await resolveAgentToken(req.headers.get("authorization"));
  if (!agent) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = await safeParseJson<{ ids?: unknown }>(req);
  if (!parsed.ok) return parsed.response;

  const ids = Array.isArray(parsed.data.ids)
    ? parsed.data.ids.filter((id): id is string => typeof id === "string" && isValidUuid(id)).slice(0, 100)
    : [];

  if (ids.length === 0) {
    return Response.json({ ok: true, acked: 0 });
  }

  const supabase = getSupabase();
  const now = new Date().toISOString();

  const { data } = await supabase
    .from("print_jobs")
    .update({ sound_ack_at: now })
    .eq("shop_id", agent.shopId)
    .in("id", ids)
    .select("id");

  return Response.json({ ok: true, acked: data?.length ?? 0 });
}
