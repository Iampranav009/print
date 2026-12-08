import { NextRequest } from "next/server";
import { getSupabase } from "@/lib/supabase";
import { scheduleCleanup } from "@/lib/retention";
import { isValidUuid } from "@/lib/upload-security";

// Public display data: names and progress only. Never return the PDF path,
// release code, payment identifiers, phone number or customer account ID.
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ shopId: string }> }
) {
  const { shopId } = await params;
  if (!isValidUuid(shopId)) {
    return Response.json({ error: "Invalid shopId" }, { status: 400 });
  }
  const supabase = getSupabase();
  scheduleCleanup();
  const query = (cols: string) => Promise.all([
    supabase.from("print_jobs")
      .select(cols)
      .eq("shop_id", shopId)
      .in("status", ["dispatched", "awaiting_release", "released", "printing"])
      .order("updated_at", { ascending: true })
      .limit(50),
    supabase.from("print_jobs")
      .select(cols)
      .eq("shop_id", shopId)
      .in("status", ["printed", "print_failed", "refunded"])
      .order("updated_at", { ascending: false })
      .limit(3),
  ]);
  const shopQuery = supabase.from("shops")
    .select("kiosk_refresh_requested_at")
    .eq("id", shopId)
    .maybeSingle();
  // Newest columns first; older schemas (migrations not yet applied) fall
  // back so the queue keeps working and labels degrade to "Customer".
  const base = "id, shop_id, status, price_paise, pages, created_at, updated_at";
  let results = await query(`${base}, display_name, avatar_url`);
  for (const cols of [`${base}, display_name`, base]) {
    if (!["42703", "PGRST204"].includes(results[0].error?.code ?? "")) break;
    results = await query(cols);
  }
  const { data: shop } = await shopQuery;
  type Row = {
    id: string; shop_id: string; status: string; price_paise: number | null; pages: number | null;
    created_at: string; updated_at: string; display_name?: string | null; avatar_url?: string | null;
  };
  const ready = results[0].data as Row[] | null;
  const recent = results[1].data as Row[] | null;
  const error = results[0].error;
  if (error) return Response.json({ error: "Queue unavailable" }, { status: 503 });
  const safe = (job: Row) => ({
    id: job.id,
    shop_id: job.shop_id,
    display_name: job.display_name || "Customer",
    avatar_url: job.avatar_url ?? null,
    pages: job.pages ?? null,
    status: job.status,
    price_paise: job.price_paise,
    created_at: job.created_at,
    updated_at: job.updated_at,
    needs_attention: job.status === "printing" &&
      Date.now() - new Date(job.updated_at).getTime() >= 10 * 60 * 1000,
  });
  const jobs = (ready ?? []).map(safe);
  const printing = jobs.find((j) => j.status === "printing");
  const active = printing ?? jobs[0] ?? null;
  return Response.json({
    active,
    queue: jobs.filter((j) => j.id !== active?.id),
    recent: (recent ?? []).map(safe),
    refresh_requested_at: shop?.kiosk_refresh_requested_at ?? null,
  }, { headers: { "Cache-Control": "no-store" } });
}
