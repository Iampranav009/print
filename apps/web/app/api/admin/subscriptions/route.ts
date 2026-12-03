// GET /api/admin/subscriptions?state=paid|trial|expired|not_started
// Every claimed shop with its subscription state + usage. Summary counts ALL shops regardless of the filter.
import { NextRequest } from "next/server";
import { getSupabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/admin";
import { ADMIN_SHOP_COLUMNS, buildAdminRows, type AdminShopRecord } from "@/lib/subscription-server";
import type { SubscriptionState } from "@/lib/subscription-types";

const STATES: SubscriptionState[] = ["paid", "trial", "expired", "not_started"];

export async function GET(req: NextRequest) {
  const gate = await requireAdmin();
  if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });

  const state = req.nextUrl.searchParams.get("state");
  if (state && !STATES.includes(state as SubscriptionState)) {
    return Response.json({ error: "Invalid state filter" }, { status: 400 });
  }

  const supabase = getSupabase();
  const { data: shops, error } = await supabase
    .from("shops")
    .select(ADMIN_SHOP_COLUMNS)
    .not("owner_id", "is", null)
    .order("created_at", { ascending: false });
  if (error) {
    console.error("[admin/subscriptions] GET failed:", error);
    return Response.json({ error: "Failed to load subscriptions" }, { status: 500 });
  }

  const rows = await buildAdminRows(supabase, (shops ?? []) as unknown as AdminShopRecord[]);
  const summary = { paid: 0, trial: 0, expired: 0, not_started: 0 };
  for (const r of rows) summary[r.state] += 1;
  return Response.json({
    subscriptions: state ? rows.filter((r) => r.state === state) : rows,
    summary,
  });
}
