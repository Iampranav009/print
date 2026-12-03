import type { SupabaseClient } from "@supabase/supabase-js";

export const PAYOUT_PLATFORM_FEE_BPS = 0;

export const PAYOUT_PAID_STATUSES = [
  "paid",
  "dispatched",
  "printing",
  "awaiting_release",
  "released",
  "printed",
] as const;

export interface VendorPayoutBalanceInput {
  jobs: Array<{ price_paise: number; payment_method?: string | null; is_virtual?: boolean | null }>;
  requests: Array<{ status: string; amount_paise?: number | null; net_payout_paise?: number | null }>;
  hasBank: boolean;
  bankVerified: boolean;
  virtualMode?: boolean;
  commissionRate?: number | null;
}

export function normalizeCommissionRate(commissionRate?: number | null): number {
  const num = Number(commissionRate ?? 0);
  if (!Number.isFinite(num)) return 0;
  return Math.min(1, Math.max(0, num));
}

export function calculateVendorPayoutBalance({
  jobs,
  requests,
  hasBank,
  bankVerified,
  virtualMode = false,
  commissionRate = 0,
}: VendorPayoutBalanceInput) {
  const rate = normalizeCommissionRate(commissionRate);
  const platform_fee_bps = Math.round(rate * 10_000);

  const realJobs = virtualMode ? [] : jobs.filter((j) => !j.is_virtual);
  const online_collection_paise = realJobs
    .filter((j) => j.payment_method !== "cash")
    .reduce((sum, j) => sum + Number(j.price_paise || 0), 0);
  const cash_collection_paise = realJobs
    .filter((j) => j.payment_method === "cash")
    .reduce((sum, j) => sum + Number(j.price_paise || 0), 0);
  const gross_revenue_paise = online_collection_paise + cash_collection_paise;

  // Gross accounting: fee is deducted once at payout request time, so
  // lifetime_available equals gross online collection and already_requested
  // sums gross amount_paise across active/settled requests.
  const lifetime_available_paise = virtualMode ? 0 : online_collection_paise;

  const already_requested_paise = requests
    .filter((r) => ["pending", "approved", "paid"].includes(r.status))
    .reduce((sum, r) => sum + Number(r.amount_paise ?? r.net_payout_paise ?? 0), 0);

  const available_paise = virtualMode
    ? 0
    : Math.max(0, lifetime_available_paise - already_requested_paise);

  return {
    platform_fee_bps,
    commission_rate: rate,
    gross_revenue_paise,
    online_collection_paise,
    cash_collection_paise,
    lifetime_available_paise,
    already_requested_paise,
    available_paise,
    has_bank: hasBank,
    bank_verified: bankVerified,
    virtual_mode: virtualMode,
  };
}

export async function getVendorPayoutBalance(
  supabase: SupabaseClient,
  shopId: string
) {
  const [
    { data: shop, error: shopErr },
    jobsInitial,
    { data: requests, error: reqErr },
    { data: bank, error: bankErr },
  ] = await Promise.all([
    supabase
      .from("shops")
      .select("virtual_mode, commission_rate")
      .eq("id", shopId)
      .maybeSingle(),
    supabase
      .from("print_jobs")
      .select("price_paise, status, payment_method, is_virtual")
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

  let jobs = jobsInitial.data as Array<{
    price_paise: number;
    payment_method?: string | null;
    is_virtual?: boolean | null;
  }> | null;
  let jobsErr = jobsInitial.error;

  if (["42703", "PGRST204"].includes(jobsErr?.code ?? "")) {
    const fallback = await supabase
      .from("print_jobs")
      .select("price_paise, status, payment_method")
      .eq("shop_id", shopId)
      .in("status", [...PAYOUT_PAID_STATUSES]);
    jobs = fallback.data;
    jobsErr = fallback.error;
  }

  if (shopErr || jobsErr || reqErr || bankErr) {
    throw new Error("Failed to compute vendor payout balance");
  }

  const summary = calculateVendorPayoutBalance({
    jobs: jobs ?? [],
    requests: (requests ?? []) as Array<{ status: string; amount_paise?: number | null; net_payout_paise?: number | null }>,
    hasBank: !!bank,
    bankVerified: bank?.verified ?? false,
    virtualMode: !!shop?.virtual_mode,
    commissionRate: (shop as { commission_rate?: number | null } | null)?.commission_rate ?? 0,
  });

  return {
    ...summary,
    requests: requests ?? [],
  };
}
