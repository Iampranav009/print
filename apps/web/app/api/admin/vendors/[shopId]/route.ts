// GET /api/admin/vendors/[shopId]?page=1 — one vendor's profile, masked payout details, Cashfree
// status, payout balance and print history (25 per page). Charts use /api/admin/payouts/overview?shopId=.

import { NextRequest } from "next/server";
import { getSupabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/admin";
import { isValidUuid } from "@/lib/upload-security";
import { getVendorPayoutBalance } from "@/lib/payout-balance";

const PAGE_SIZE = 25;
const mask = (value: string | null | undefined, keep = 4) =>
  value ? `${"•".repeat(Math.max(0, value.length - keep))}${value.slice(-keep)}` : null;

export async function GET(req: NextRequest, { params }: { params: Promise<{ shopId: string }> }) {
  const gate = await requireAdmin();
  if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });

  const { shopId } = await params;
  if (!isValidUuid(shopId)) return Response.json({ error: "Invalid shop id" }, { status: 400 });
  const pageRaw = req.nextUrl.searchParams.get("page") ?? "1";
  if (!/^[1-9]\d{0,3}$/.test(pageRaw)) return Response.json({ error: "Invalid page" }, { status: 400 });
  const page = Number(pageRaw);

  const supabase = getSupabase();
  const { data: shop, error: shopErr } = await supabase
    .from("shops")
    .select("id, name, location, status, virtual_mode, owner_id, contact_email, contact_phone, created_at, commission_rate, payouts_on_hold, payouts_hold_reason, payouts_held_at")
    .eq("id", shopId)
    .maybeSingle();
  if (shopErr) return Response.json({ error: "Failed to load vendor" }, { status: 500 });
  if (!shop) return Response.json({ error: "Vendor not found" }, { status: 404 });

  const [{ data: profile }, { data: bank }, jobsRes, balance] = await Promise.all([
    shop.owner_id
      ? supabase.from("vendor_profiles").select("full_name, phone, address").eq("user_id", shop.owner_id).maybeSingle()
      : Promise.resolve({ data: null }),
    supabase
      .from("vendor_bank_details")
      .select("account_holder_name, account_number, ifsc_code, bank_name, upi_id, pan, verified, cashfree_vendor_id, cashfree_status, cashfree_status_reason, cashfree_synced_at")
      .eq("shop_id", shopId)
      .maybeSingle(),
    supabase
      .from("print_jobs")
      .select("id, created_at, status, price_paise, pages, copies, color, payment_method, split_vendor_id, failure_reason", { count: "exact" })
      .eq("shop_id", shopId)
      .order("created_at", { ascending: false })
      .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1),
    getVendorPayoutBalance(supabase, shopId).catch(() => null),
  ]);

  return Response.json({
    shop,
    profile,
    bank: bank
      ? {
          ...bank,
          account_number: mask(bank.account_number),
          pan: mask(bank.pan),
        }
      : null,
    balance,
    jobs: jobsRes.data ?? [],
    jobs_total: jobsRes.count ?? 0,
    page,
    page_size: PAGE_SIZE,
  }, { headers: { "Cache-Control": "private, no-store" } });
}
