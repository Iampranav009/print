// PATCH /api/admin/subscriptions/[shopId] — trial/plan controls. Every change writes a subscription_events row.
import { NextRequest } from "next/server";
import { getSupabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/admin";
import { safeParseJson } from "@/lib/upload-security";
import { planAdminAction } from "@/lib/subscription";
import {
  ADMIN_SHOP_COLUMNS,
  UUID_RE,
  buildAdminRows,
  logSubscriptionEvent,
  type AdminShopRecord,
} from "@/lib/subscription-server";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ shopId: string }> }) {
  const gate = await requireAdmin();
  if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });

  const { shopId } = await params;
  if (!UUID_RE.test(shopId)) return Response.json({ error: "Invalid shop id" }, { status: 400 });

  const parsed = await safeParseJson(req);
  if (!parsed.ok) return parsed.response;

  const supabase = getSupabase();
  const { data: shop, error: loadErr } = await supabase
    .from("shops")
    .select(ADMIN_SHOP_COLUMNS)
    .eq("id", shopId)
    .not("owner_id", "is", null)
    .maybeSingle();
  if (loadErr) return Response.json({ error: "Failed to load shop" }, { status: 500 });
  if (!shop) return Response.json({ error: "Shop not found" }, { status: 404 });
  const record = shop as unknown as AdminShopRecord;

  const now = new Date();
  const result = planAdminAction(record, parsed.data, now);
  if (!result.ok) return Response.json({ error: result.error }, { status: 400 });

  const { error: updErr } = await supabase.from("shops").update(result.patch).eq("id", shopId);
  if (updErr) {
    console.error("[admin/subscriptions] PATCH failed:", updErr);
    return Response.json({ error: "Failed to update subscription" }, { status: 500 });
  }

  await logSubscriptionEvent(supabase, shopId, result.kind, gate.user!.id, {
    action: (parsed.data as { action?: string }).action,
    before: {
      plan: record.plan,
      trial_ends_at: record.trial_ends_at,
      plan_period_end: record.plan_period_end,
    },
    patch: result.patch,
  });

  const [row] = await buildAdminRows(supabase, [{ ...record, ...result.patch } as AdminShopRecord], now);
  return Response.json({ ok: true, subscription: row });
}
