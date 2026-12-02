import type { SupabaseClient } from "@supabase/supabase-js";

export const PAYOUT_PLATFORM_FEE_BPS = 200; // 2.00%

export const PAYOUT_PAID_STATUSES = [
  "paid",
  "dispatched",
  "printing",
  "awaiting_release",
  "released",
  "printed",
] as const;

export interface VendorPayoutBalanceInput {
  jobs: Array<{ price_paise: number; payment_method?: string | null }>;
  requests: Array<{ status: string; net_payout_paise: number }>;
  hasBank: boolean;
  bankVerified: boolean;
}

export function calculateVendorPayoutBalance({
  jobs,
  requests,
  hasBank,
  bankVerified,
}: VendorPayoutBalanceInput) {
  const online_collection_paise = jobs
    .filter((j) => j.payment_method !== "cash")
    .reduce((sum, j) => sum + Number(j.price_paise || 0), 0);
  const cash_collection_paise = jobs
    .filter((j) => j.payment_method === "cash")
    .reduce((sum, j) => sum + Number(j.price_paise || 0), 0);
  const gross_revenue_paise = online_collection_paise + cash_collection_paise;
  const platform_fee_paise = Math.floor(
    (online_collection_paise * PAYOUT_PLATFORM_FEE_BPS) / 10_000
  );
  const lifetime_available_paise = Math.max(
    0,
    online_collection_paise - platform_fee_paise
  );

  const already_requested_paise = requests
    .filter((r) => ["pending", "approved", "paid"].includes(r.status))
    .reduce((sum, r) => sum + Number(r.net_payout_paise || 0), 0);

  const available_paise = Math.max(
    0,
    lifetime_available_paise - already_requested_paise
  );

  return {
    platform_fee_bps: PAYOUT_PLATFORM_FEE_BPS,
    gross_revenue_paise,
    online_collection_paise,
    cash_collection_paise,
    lifetime_available_paise,
    already_requested_paise,
    available_paise,
    has_bank: hasBank,
    bank_verified: bankVerified,
  };
}

export async function getVendorPayoutBalance(
  supabase: SupabaseClient,
  shopId: string
) {
  const [{ data: jobs, error: jobsErr }, { data: requests, error: reqErr }, { data: bank, error: bankErr }] =
    await Promise.all([
      supabase
        .from("print_jobs")
        .select("price_paise, status, payment_method")
        .eq("shop_id", shopId)
        .in("status", [...PAYOUT_PAID_STATUSES]),
      supabase
        .from("payout_requests")
        .select("*")
        .eq("shop_id", shopId)
        .order("created_at", { ascending: false }),
      supabase
        .from("vendor_bank_details")
        .select("shop_id, verified")
        .eq("shop_id", shopId)
        .maybeSingle(),
    ]);

  if (jobsErr || reqErr || bankErr) {
    throw new Error("Failed to compute vendor payout balance");
  }

  const summary = calculateVendorPayoutBalance({
    jobs: (jobs ?? []) as Array<{ price_paise: number; payment_method?: string | null }>,
    requests: (requests ?? []) as Array<{ status: string; net_payout_paise: number }>,
    hasBank: !!bank,
    bankVerified: bank?.verified ?? false,
  });

  return {
    ...summary,
    requests: requests ?? [],
  };
}
