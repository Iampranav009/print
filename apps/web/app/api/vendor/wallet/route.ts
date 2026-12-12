// GET /api/vendor/wallet — compact wallet summary for the top-nav chip.
// Same math as /api/vendor/payouts but returns only what the wallet UI
// needs, so the header can refresh cheaply on every page.

import { createClient as createServerSupabase } from "@/lib/supabase/server";
import { getSupabase } from "@/lib/supabase";
import { calculateVendorPayoutBalance, PAYOUT_PAID_STATUSES } from "@/lib/payout-balance";

export async function GET() {
  const authed = await createServerSupabase();
  const { data: { user } } = await authed.auth.getUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const supabase = getSupabase();
  const { data: shop } = await supabase
    .from("shops")
    .select("id, virtual_mode, commission_rate, payouts_on_hold")
    .eq("owner_id", user.id)
    .maybeSingle();
  if (!shop) return Response.json({ error: "No shop assigned" }, { status: 404 });

  const [jobsInitial, { data: requests }, { data: bank }] = await Promise.all([
    supabase
      .from("print_jobs")
      .select("price_paise, payment_method, is_virtual, split_vendor_id")
      .eq("shop_id", shop.id)
      .in("status", [...PAYOUT_PAID_STATUSES]),
    supabase
      .from("payout_requests")
      .select("status, amount_paise, net_payout_paise")
      .eq("shop_id", shop.id),
    supabase
      .from("vendor_bank_details")
      .select("verified")
      .eq("shop_id", shop.id)
      .maybeSingle(),
  ]);

  if (jobsInitial.error) {
    // No fallback without split_vendor_id/is_virtual: that would overstate the balance, so fail closed.
    console.error("[vendor/wallet] jobs query failed:", jobsInitial.error.message);
    return Response.json({ error: "Failed to load wallet" }, { status: 500 });
  }
  const jobs = jobsInitial.data as Array<{
    price_paise: number;
    payment_method?: string | null;
    is_virtual?: boolean | null;
    split_vendor_id?: string | null;
  }> | null;

  const summary = calculateVendorPayoutBalance({
    jobs: jobs ?? [],
    requests: (requests ?? []) as Array<{ status: string; amount_paise?: number | null; net_payout_paise?: number | null }>,
    hasBank: !!bank,
    bankVerified: !!bank?.verified,
    virtualMode: !!shop.virtual_mode,
    commissionRate: (shop as { commission_rate?: number | null }).commission_rate ?? 0,
    onHold: !!(shop as { payouts_on_hold?: boolean | null }).payouts_on_hold,
  });

  return Response.json({
    currency: "INR",
    platform_fee_bps: summary.platform_fee_bps,
    available_paise: summary.available_paise,
    lifetime_earned_paise: summary.lifetime_available_paise,
    withheld_paise: summary.already_requested_paise,
    can_withdraw: !shop.virtual_mode && !!bank?.verified && summary.available_paise > 0,
    payouts_on_hold: summary.payouts_on_hold,
    auto_settled_paise: summary.auto_settled_paise,
    bank_verified: !!bank?.verified,
    virtual_mode: !!shop.virtual_mode,
    online_collection_paise: summary.online_collection_paise,
    cash_collection_paise: summary.cash_collection_paise,
    total_collection_paise: summary.gross_revenue_paise,
  });
}
