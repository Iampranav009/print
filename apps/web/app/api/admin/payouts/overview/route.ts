// GET /api/admin/payouts/overview?from=YYYY-MM-DD&to=YYYY-MM-DD&granularity=day|week|month[&shopId=]
// Revenue KPIs (today / week / month / lifetime, IST), a revenue + prints series for the chosen
// range, how the money was settled (Cashfree auto-split, cash, held with HIMMER), and payout totals.

import { NextRequest } from "next/server";
import { getSupabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/admin";
import { isValidUuid } from "@/lib/upload-security";
import { REVENUE_STATUSES, buildSeries, parseRange, periodTotals } from "@/lib/revenue-series";

interface JobRow {
  shop_id: string;
  created_at: string;
  price_paise: number;
  pages: number | null;
  copies: number | null;
  color: boolean | null;
  payment_method: string | null;
  split_vendor_id: string | null;
}

export async function GET(req: NextRequest) {
  const gate = await requireAdmin();
  if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });

  const params = req.nextUrl.searchParams;
  const range = parseRange(params.get("from"), params.get("to"), params.get("granularity"));
  if (typeof range === "string") return Response.json({ error: range }, { status: 400 });
  const shopId = params.get("shopId");
  if (shopId && !isValidUuid(shopId)) return Response.json({ error: "Invalid shopId" }, { status: 400 });

  const supabase = getSupabase();
  // shortcut: aggregates in memory over every paid job; move to a SQL view once job volume makes this slow.
  let jobsQuery = supabase
    .from("print_jobs")
    .select("shop_id, created_at, price_paise, pages, copies, color, payment_method, split_vendor_id")
    .in("status", REVENUE_STATUSES)
    .eq("is_virtual", false);
  let paymentsQuery = supabase
    .from("payments")
    .select("status, amount_paise, created_at, print_jobs!inner(shop_id)")
    .gte("created_at", range.since)
    .lt("created_at", range.until);
  let payoutsQuery = supabase.from("payout_requests").select("status, amount_paise, net_payout_paise");
  if (shopId) {
    jobsQuery = jobsQuery.eq("shop_id", shopId);
    paymentsQuery = paymentsQuery.eq("print_jobs.shop_id", shopId);
    payoutsQuery = payoutsQuery.eq("shop_id", shopId);
  }

  const [jobsRes, paymentsRes, payoutsRes] = await Promise.all([jobsQuery, paymentsQuery, payoutsQuery]);
  if (jobsRes.error || paymentsRes.error || payoutsRes.error) {
    console.error("[admin/payouts/overview] query failed", jobsRes.error ?? paymentsRes.error ?? payoutsRes.error);
    return Response.json({ error: "Failed to load overview" }, { status: 500 });
  }

  const jobs = (jobsRes.data ?? []) as JobRow[];
  const inRange = jobs.filter((j) => j.created_at >= range.since && j.created_at < range.until);

  const settlement = { auto_settled_paise: 0, cash_paise: 0, held_with_himmer_paise: 0 };
  for (const j of inRange) {
    if (j.payment_method === "cash") settlement.cash_paise += j.price_paise;
    else if (j.split_vendor_id) settlement.auto_settled_paise += j.price_paise;
    else settlement.held_with_himmer_paise += j.price_paise;
  }

  const transactions = { captured: 0, failed: 0, refunded: 0, pending: 0, refunded_paise: 0 };
  for (const p of paymentsRes.data ?? []) {
    const key = p.status as keyof typeof transactions;
    if (key in transactions && key !== "refunded_paise") transactions[key] += 1;
    if (p.status === "refunded") transactions.refunded_paise += Number(p.amount_paise ?? 0);
  }

  const payouts = { pending_paise: 0, approved_paise: 0, paid_paise: 0 };
  for (const p of payoutsRes.data ?? []) {
    const amount = Number(p.net_payout_paise ?? p.amount_paise ?? 0);
    if (p.status === "pending") payouts.pending_paise += amount;
    else if (p.status === "approved") payouts.approved_paise += amount;
    else if (p.status === "paid") payouts.paid_paise += amount;
  }

  const series = buildSeries(inRange, range.from, range.to, range.granularity);
  return Response.json({
    range: { from: range.from, to: range.to, granularity: range.granularity },
    kpis: periodTotals(jobs),
    range_totals: {
      revenue_paise: series.reduce((s, b) => s + b.revenue_paise, 0),
      prints: series.reduce((s, b) => s + b.prints, 0),
      jobs: inRange.length,
    },
    settlement,
    transactions,
    payouts,
    series,
  }, { headers: { "Cache-Control": "private, no-store" } });
}
