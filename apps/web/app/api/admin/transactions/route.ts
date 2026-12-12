// GET /api/admin/transactions?from&to&shopId&status&method&settlement=auto|manual&page
// Every customer payment (online and cash) with its job, shop and how it settles. 50 per page.

import { NextRequest } from "next/server";
import { getSupabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/admin";
import { isValidUuid } from "@/lib/upload-security";
import { parseRange } from "@/lib/revenue-series";

const PAGE_SIZE = 50;
const STATUSES = ["pending", "captured", "failed", "refunded"];
const METHODS = ["online", "cash"];

interface Row {
  id: string;
  status: string | null;
  amount_paise: number | null;
  payment_method: string | null;
  razorpay_order_id: string | null;
  razorpay_payment_id: string | null;
  refund_status: string | null;
  created_at: string;
  print_jobs: { id: string; shop_id: string; status: string; split_vendor_id: string | null; pages: number | null; copies: number | null; color: boolean | null };
}

export async function GET(req: NextRequest) {
  const gate = await requireAdmin();
  if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });

  const params = req.nextUrl.searchParams;
  const range = parseRange(params.get("from"), params.get("to"), null);
  if (typeof range === "string") return Response.json({ error: range }, { status: 400 });
  const shopId = params.get("shopId");
  const status = params.get("status");
  const method = params.get("method");
  const settlement = params.get("settlement");
  const pageRaw = params.get("page") ?? "1";
  if (!/^[1-9]\d{0,3}$/.test(pageRaw)) return Response.json({ error: "Invalid page" }, { status: 400 });
  const page = Number(pageRaw);
  if (shopId && !isValidUuid(shopId)) return Response.json({ error: "Invalid shopId" }, { status: 400 });
  if (status && !STATUSES.includes(status)) return Response.json({ error: "Invalid status" }, { status: 400 });
  if (method && !METHODS.includes(method)) return Response.json({ error: "Invalid method" }, { status: 400 });
  if (settlement && !["auto", "manual"].includes(settlement)) return Response.json({ error: "Invalid settlement" }, { status: 400 });

  const supabase = getSupabase();
  let query = supabase
    .from("payments")
    .select(
      "id, status, amount_paise, payment_method, razorpay_order_id, razorpay_payment_id, refund_status, created_at, print_jobs!inner(id, shop_id, status, split_vendor_id, pages, copies, color)",
      { count: "exact" }
    )
    .gte("created_at", range.since)
    .lt("created_at", range.until)
    .order("created_at", { ascending: false })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  if (shopId) query = query.eq("print_jobs.shop_id", shopId);
  if (status) query = query.eq("status", status);
  if (method) query = query.eq("payment_method", method);
  if (settlement === "auto") query = query.not("print_jobs.split_vendor_id", "is", null);
  if (settlement === "manual") query = query.is("print_jobs.split_vendor_id", null);

  const { data, error, count } = await query;
  if (error) {
    console.error("[admin/transactions] GET failed", error);
    return Response.json({ error: "Failed to load transactions" }, { status: 500 });
  }

  const rows = (data ?? []) as unknown as Row[];
  const shopIds = Array.from(new Set(rows.map((r) => r.print_jobs.shop_id)));
  const { data: shops } = shopIds.length
    ? await supabase.from("shops").select("id, name").in("id", shopIds)
    : { data: [] as { id: string; name: string }[] };
  const names = new Map((shops ?? []).map((s) => [s.id, s.name]));

  return Response.json({
    page,
    page_size: PAGE_SIZE,
    total: count ?? 0,
    transactions: rows.map((r) => ({
      id: r.id,
      created_at: r.created_at,
      amount_paise: r.amount_paise ?? 0,
      status: r.status,
      method: r.payment_method ?? "online",
      order_id: r.razorpay_order_id,
      payment_id: r.razorpay_payment_id,
      refund_status: r.refund_status,
      job_id: r.print_jobs.id,
      job_status: r.print_jobs.status,
      sheets: Number(r.print_jobs.pages ?? 0) * Number(r.print_jobs.copies ?? 1),
      color: !!r.print_jobs.color,
      shop_id: r.print_jobs.shop_id,
      shop_name: names.get(r.print_jobs.shop_id) ?? "(unknown)",
      // Cashfree settles split orders T+1; others stay with HIMMER until a manual payout.
      settlement: r.payment_method === "cash" ? "cash" : r.print_jobs.split_vendor_id ? "auto" : "manual",
    })),
  }, { headers: { "Cache-Control": "private, no-store" } });
}
