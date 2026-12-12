// Admin: list and update payout requests across every vendor.
//
// GET   /api/admin/payouts?status=pending|approved|rejected|paid
// PATCH /api/admin/payouts   { id, status, admin_note? }

import { NextRequest } from "next/server";
import { getSupabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/admin";
import { isValidUuid, safeParseJson } from "@/lib/upload-security";

function maskAccount<T extends { account_number?: string | null }>(b: T | null): T | null {
  if (!b?.account_number) return b;
  return { ...b, account_number: `••••${String(b.account_number).slice(-4)}` };
}

export async function GET(req: NextRequest) {
  const gate = await requireAdmin();
  if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });

  const supabase = getSupabase();
  const statusFilter = req.nextUrl.searchParams.get("status");

  let query = supabase
    .from("payout_requests")
    .select(
      "id, shop_id, requested_by, amount_paise, platform_fee_paise, net_payout_paise, status, note, admin_note, processed_by, processed_at, created_at, updated_at"
    )
    .order("created_at", { ascending: false });

  if (statusFilter && !["pending", "approved", "rejected", "paid"].includes(statusFilter)) {
    return Response.json({ error: "Invalid status" }, { status: 400 });
  }
  if (statusFilter) {
    query = query.eq("status", statusFilter);
  }

  const { data: requests, error } = await query;
  if (error) {
    console.error("[admin/payouts] GET failed:", error);
    return Response.json({ error: "Failed to load payout requests" }, { status: 500 });
  }

  const shopIds = Array.from(new Set((requests ?? []).map((r) => r.shop_id as string)));
  const [{ data: shops }, { data: banks }] = await Promise.all([
    shopIds.length
      ? supabase
          .from("shops")
          .select("id, name, location, owner_id")
          .in("id", shopIds)
      : Promise.resolve({ data: [] as { id: string; name: string; location: string | null; owner_id: string | null }[] }),
    shopIds.length
      ? supabase
          .from("vendor_bank_details")
          .select("shop_id, account_holder_name, account_number, ifsc_code, bank_name, upi_id, verified")
          .in("shop_id", shopIds)
      : Promise.resolve({ data: [] as { shop_id: string; account_number?: string | null }[] }),
  ]);

  const shopMap = new Map((shops ?? []).map((s) => [s.id, s]));
  const bankMap = new Map((banks ?? []).map((b) => [b.shop_id, b]));

  const enriched = (requests ?? []).map((r) => ({
    ...r,
    shop: shopMap.get(r.shop_id as string) ?? null,
    bank: maskAccount(bankMap.get(r.shop_id as string) ?? null),
  }));

  // Full numbers only via the per-vendor reveal (GET /api/admin/vendors/bank?shopId=…&reveal=1).
  return Response.json({ requests: enriched }, { headers: { "Cache-Control": "private, no-store" } });
}

interface PatchBody {
  id?: string;
  status?: "approved" | "rejected" | "paid";
  admin_note?: unknown;
}

export async function PATCH(req: NextRequest) {
  const gate = await requireAdmin();
  if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });

  const parsed = await safeParseJson<PatchBody>(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  if (!body.id || !body.status) {
    return Response.json({ error: "id and status are required" }, { status: 400 });
  }
  if (!isValidUuid(body.id)) {
    return Response.json({ error: "Invalid payout request ID" }, { status: 400 });
  }
  if (!["approved", "rejected", "paid"].includes(body.status)) {
    return Response.json({ error: "invalid status" }, { status: 400 });
  }
  if (body.admin_note !== undefined && body.admin_note !== null && typeof body.admin_note !== "string") {
    return Response.json({ error: "admin_note must be a string" }, { status: 400 });
  }

  const adminNote = typeof body.admin_note === "string" ? body.admin_note.trim().slice(0, 1000) || null : null;

  const supabase = getSupabase();
  const { data, error } = await supabase.rpc("process_vendor_payout_request", {
    p_request_id: body.id,
    p_status: body.status,
    p_processed_by: gate.user!.id,
    p_admin_note: adminNote,
  });

  if (error) {
    const msg = error.message || "";
    if (msg.includes("PAYOUT_NOT_FOUND")) {
      return Response.json({ error: "Payout request not found" }, { status: 404 });
    }
    if (msg.includes("INVALID_TRANSITION:")) {
      const current = msg.split("INVALID_TRANSITION:")[1]?.trim() || "current";
      return Response.json(
        { error: `Invalid payout status transition from ${current} to ${body.status}` },
        { status: 409 }
      );
    }
    if (msg.includes("PAYOUTS_ON_HOLD")) {
      return Response.json({ error: "This vendor's payouts are on hold. Resume them first." }, { status: 409 });
    }
    if (msg.includes("VIRTUAL_MODE_BLOCKED")) {
      return Response.json({ error: "Payouts are disabled while test mode is active" }, { status: 409 });
    }
    if (msg.includes("BANK_NOT_VERIFIED")) {
      return Response.json({ error: "Vendor bank details are not verified" }, { status: 409 });
    }
    if (msg.includes("INSUFFICIENT_BALANCE")) {
      return Response.json({ error: "Available printed balance no longer covers this payout request" }, { status: 409 });
    }
    if (msg.includes("INVALID_STATUS")) {
      return Response.json({ error: "invalid status" }, { status: 400 });
    }
    console.error("[admin/payouts] PATCH RPC failed", error.message);
    return Response.json({ error: "Failed to update payout request" }, { status: 500 });
  }

  return Response.json({ request: data });
}
