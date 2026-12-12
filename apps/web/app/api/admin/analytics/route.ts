// GET /api/admin/analytics — platform-wide numbers across every shop.
//
// Returns totals for prints (color / B&W), gross revenue collected, the platform
// share from each shop's commission_rate (0 today), net owed to vendors, and a
// per-shop breakdown so the admin can spot outliers.

import { getSupabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/admin";

import { normalizeCommissionRate } from "@/lib/payout-balance";

const PAID_STATUSES = [
  "paid",
  "dispatched",
  "printing",
  "awaiting_release",
  "released",
  "printed",
];

export async function GET() {
  const gate = await requireAdmin();
  if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });

  const supabase = getSupabase();

  const [{ data: shops }, { data: jobs }, { data: payouts }] = await Promise.all([
    supabase.from("shops").select("id, name, location, status, created_at, commission_rate"),
    supabase
      .from("print_jobs")
      .select("shop_id, price_paise, pages, copies, color, status, created_at")
      .in("status", PAID_STATUSES),
    supabase
      .from("payout_requests")
      .select("shop_id, status, net_payout_paise, amount_paise"),
  ]);

  const summary = {
    total_shops: (shops ?? []).length,
    active_shops: (shops ?? []).filter((s) => s.status === "active").length,
    total_prints: 0,
    color_prints: 0,
    bw_prints: 0,
    gross_revenue_paise: 0,
    color_revenue_paise: 0,
    bw_revenue_paise: 0,
    platform_fee_paise: 0,
    net_vendor_earnings_paise: 0,
    pending_payout_paise: 0,
    paid_out_paise: 0,
    total_jobs: (jobs ?? []).length,
  };

  const perShop = new Map<string, {
    shop_id: string;
    shop_name: string;
    location: string | null;
    prints: number;
    color_prints: number;
    bw_prints: number;
    revenue_paise: number;
    net_earnings_paise: number;
    platform_fee_paise: number;
  }>();

  const shopMap = new Map((shops ?? []).map((s) => [s.id, s]));

  for (const j of jobs ?? []) {
    const sheets = (j.pages as number) * (j.copies as number);
    summary.total_prints += sheets;
    summary.gross_revenue_paise += j.price_paise as number;
    if (j.color) {
      summary.color_prints += sheets;
      summary.color_revenue_paise += j.price_paise as number;
    } else {
      summary.bw_prints += sheets;
      summary.bw_revenue_paise += j.price_paise as number;
    }

    const shopId = j.shop_id as string;
    const shop = shopMap.get(shopId);
    const bucket = perShop.get(shopId) ?? {
      shop_id: shopId,
      shop_name: shop?.name ?? "(unknown)",
      location: shop?.location ?? null,
      prints: 0,
      color_prints: 0,
      bw_prints: 0,
      revenue_paise: 0,
      net_earnings_paise: 0,
      platform_fee_paise: 0,
    };
    bucket.prints += sheets;
    bucket.revenue_paise += j.price_paise as number;
    if (j.color) bucket.color_prints += sheets;
    else bucket.bw_prints += sheets;
    perShop.set(shopId, bucket);
  }

  for (const bucket of perShop.values()) {
    const rate = normalizeCommissionRate(shopMap.get(bucket.shop_id)?.commission_rate as number | null);
    bucket.platform_fee_paise = Math.floor(bucket.revenue_paise * rate);
    bucket.net_earnings_paise = bucket.revenue_paise - bucket.platform_fee_paise;
    summary.platform_fee_paise += bucket.platform_fee_paise;
  }
  summary.net_vendor_earnings_paise = summary.gross_revenue_paise - summary.platform_fee_paise;

  for (const p of payouts ?? []) {
    if (p.status === "pending" || p.status === "approved") {
      summary.pending_payout_paise += p.net_payout_paise as number;
    } else if (p.status === "paid") {
      summary.paid_out_paise += p.net_payout_paise as number;
    }
  }

  const byShop = Array.from(perShop.values()).sort((a, b) => b.revenue_paise - a.revenue_paise);

  return Response.json({
    platform_fee_bps: summary.gross_revenue_paise
      ? Math.round((summary.platform_fee_paise / summary.gross_revenue_paise) * 10_000)
      : 0,
    summary,
    by_shop: byShop,
  });
}
