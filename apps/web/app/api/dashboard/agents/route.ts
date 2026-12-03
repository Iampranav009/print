import { getSupabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/admin";
import { isValidUuid } from "@/lib/upload-security";
import { NextRequest } from "next/server";

export async function GET(req: NextRequest) {
  const gate = await requireAdmin();
  if (gate.error) {
    return Response.json({ error: gate.error }, { status: gate.status });
  }

  const shopId = req.nextUrl.searchParams.get("shopId");
  if (!isValidUuid(shopId)) {
    return Response.json({ error: "Valid shopId (UUID) required" }, { status: 400 });
  }

  const supabase = getSupabase();

  const { data: agents } = await supabase
    .from("agents")
    .select("id, status, last_heartbeat, platform")
    .eq("shop_id", shopId);

  return Response.json({ agents: agents || [] });
}
