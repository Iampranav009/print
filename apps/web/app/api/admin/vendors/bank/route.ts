// Admin bank verification.
//
// GET   /api/admin/vendors/bank                     — list every vendor bank record (masked PII)
// GET   /api/admin/vendors/bank?countOnly=1         — pending verification count only (no PII)
// GET   /api/admin/vendors/bank?shopId=…            — one shop's masked bank record
// GET   /api/admin/vendors/bank?shopId=…&reveal=1   — same, with the full account number (logged)
// PATCH /api/admin/vendors/bank { shop_id, verified }
//        — flip the verified flag on the shop's bank record (revoking also blocks Cashfree split)

import { NextRequest } from "next/server";
import { getSupabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/admin";
import { isValidUuid, safeParseJson } from "@/lib/upload-security";
import { syncShopVendor } from "@/lib/vendor-settlement";
import { setVendorActive } from "@/lib/cashfree";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

function maskBankValue(value: string | null | undefined, keep = 4): string | null {
  if (!value) return null;
  const s = String(value);
  if (s.length <= keep) return "•".repeat(s.length);
  return `${"•".repeat(s.length - keep)}${s.slice(-keep)}`;
}

const BANK_RESPONSE_COLUMNS =
  "shop_id, account_holder_name, account_number, ifsc_code, bank_name, branch, upi_id, pan, verified, cashfree_status, cashfree_status_reason, cashfree_synced_at, created_at, updated_at";

function maskBankRow<T extends { account_number?: string | null; pan?: string | null }>(b: T): T {
  return {
    ...b,
    account_number: maskBankValue(b.account_number),
    pan: maskBankValue(b.pan),
  };
}

export async function GET(req: NextRequest) {
  const gate = await requireAdmin();
  if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });

  const supabase = getSupabase();

  if (req.nextUrl.searchParams.get("countOnly") === "1") {
    const { count, error } = await supabase
      .from("vendor_bank_details")
      .select("shop_id", { count: "exact", head: true })
      .eq("verified", false);
    if (error) {
      console.error("[admin/vendors/bank] countOnly failed:", error.message);
      return Response.json({ error: "Failed to count pending bank verifications" }, { status: 500, headers: NO_STORE });
    }
    return Response.json({ pending_count: count ?? 0 }, { headers: NO_STORE });
  }

  const shopId = req.nextUrl.searchParams.get("shopId");

  if (shopId) {
    if (!isValidUuid(shopId)) {
      return Response.json({ error: "Invalid shopId" }, { status: 400, headers: NO_STORE });
    }
    const { data, error } = await supabase
      .from("vendor_bank_details")
      .select(BANK_RESPONSE_COLUMNS)
      .eq("shop_id", shopId)
      .maybeSingle();
    if (error) {
      console.error("[admin/vendors/bank] GET one failed:", error.message);
      return Response.json({ error: "Failed to load bank details" }, { status: 500, headers: NO_STORE });
    }
    if (!data) return Response.json({ error: "Not found" }, { status: 404, headers: NO_STORE });
    if (req.nextUrl.searchParams.get("reveal") === "1") {
      // Admin needs the full account number to verify it and to send a manual payout. PAN stays masked.
      console.info("[admin/vendors/bank] account number revealed", { shopId, adminId: gate.user?.id });
      return Response.json(
        { bank: { ...data, pan: maskBankValue(data.pan) } },
        { headers: NO_STORE }
      );
    }
    return Response.json({ bank: maskBankRow(data) }, { headers: NO_STORE });
  }

  const { data: banks, error } = await supabase
    .from("vendor_bank_details")
    .select(BANK_RESPONSE_COLUMNS)
    .order("updated_at", { ascending: false });
  if (error) {
    console.error("[admin/vendors/bank] GET list failed:", error.message);
    return Response.json({ error: "Failed to load bank details" }, { status: 500, headers: NO_STORE });
  }

  const shopIds = (banks ?? []).map((b) => b.shop_id as string);
  const { data: shops } = shopIds.length
    ? await supabase.from("shops").select("id, name, location, owner_id").in("id", shopIds)
    : { data: [] as { id: string; name: string; location: string | null; owner_id: string | null }[] };

  const ownerIds = Array.from(new Set((shops ?? []).map((s) => s.owner_id).filter(Boolean) as string[]));
  const { data: profiles } = ownerIds.length
    ? await supabase.from("vendor_profiles").select("user_id, full_name, phone").in("user_id", ownerIds)
    : { data: [] as { user_id: string; full_name: string; phone: string }[] };

  const shopMap = new Map((shops ?? []).map((s) => [s.id, s]));
  const profileMap = new Map((profiles ?? []).map((p) => [p.user_id, p]));

  const rows = (banks ?? []).map((b) => {
    const shop = shopMap.get(b.shop_id as string);
    const profile = shop?.owner_id ? profileMap.get(shop.owner_id) ?? null : null;
    return {
      shop_id: b.shop_id,
      shop_name: shop?.name ?? "(unknown)",
      shop_location: shop?.location ?? null,
      vendor_name: profile?.full_name ?? null,
      vendor_phone: profile?.phone ?? null,
      account_holder_name: b.account_holder_name,
      account_number: maskBankValue(b.account_number),
      ifsc_code: b.ifsc_code,
      bank_name: b.bank_name,
      branch: b.branch,
      upi_id: b.upi_id,
      pan: maskBankValue(b.pan),
      cashfree_status: b.cashfree_status,
      cashfree_status_reason: b.cashfree_status_reason,
      verified: b.verified,
      created_at: b.created_at,
      updated_at: b.updated_at,
    };
  });

  return Response.json({ banks: rows }, { headers: NO_STORE });
}

interface PatchBody {
  shop_id?: string;
  verified?: boolean;
  resync?: boolean;
}

export async function PATCH(req: NextRequest) {
  const gate = await requireAdmin();
  if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });

  const parsed = await safeParseJson<PatchBody>(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  if (body.resync === true && isValidUuid(body.shop_id)) {
    const cashfree_status = await syncShopVendor(getSupabase(), body.shop_id, null);
    return Response.json({ cashfree_status }, { headers: NO_STORE });
  }
  if (!isValidUuid(body.shop_id) || typeof body.verified !== "boolean") {
    return Response.json({ error: "Valid shop_id (UUID) and verified (boolean) are required" }, { status: 400, headers: NO_STORE });
  }

  const supabase = getSupabase();
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("vendor_bank_details")
    .update({ verified: body.verified, updated_at: now })
    .eq("shop_id", body.shop_id)
    .select(`${BANK_RESPONSE_COLUMNS}, cashfree_vendor_id`)
    .maybeSingle();

  if (error) {
    console.error("[admin/vendors/bank] PATCH failed:", error.message);
    return Response.json({ error: "Failed to update bank verification" }, { status: 500, headers: NO_STORE });
  }
  if (!data) {
    return Response.json({ error: "Not found" }, { status: 404, headers: NO_STORE });
  }

  let cashfreeStatus = data.cashfree_status as string | null;
  if (!body.verified && data.cashfree_vendor_id && data.cashfree_status === "ACTIVE") {
    try {
      cashfreeStatus = await setVendorActive(data.cashfree_vendor_id as string, false);
      await supabase
        .from("vendor_bank_details")
        .update({ cashfree_status: cashfreeStatus, cashfree_synced_at: now })
        .eq("shop_id", body.shop_id);
    } catch (err) {
      console.error("[admin/vendors/bank] Cashfree vendor block failed", {
        shopId: body.shop_id,
        message: err instanceof Error ? err.message : "unknown",
      });
    }
  }

  const { cashfree_vendor_id: _cfVendorId, ...safeBank } = data as typeof data & { cashfree_vendor_id?: unknown };
  void _cfVendorId;
  return Response.json(
    { bank: maskBankRow({ ...safeBank, cashfree_status: cashfreeStatus }) },
    { headers: NO_STORE }
  );
}
