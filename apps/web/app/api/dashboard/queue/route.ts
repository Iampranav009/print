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

  const { data: jobs } = await supabase
    .from("print_jobs")
    .select("id, status, pages, copies, color, paper, price_paise, created_at")
    .eq("shop_id", shopId)
    .order("created_at", { ascending: false })
    .limit(50);

  return Response.json({ jobs: jobs || [] });
}
