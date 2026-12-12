// Admin bank verification.
//
// GET   /api/admin/vendors/bank                     — list every vendor bank record with review-relevant metadata
// GET   /api/admin/vendors/bank?shopId=…            — one shop's full bank record (unmasked)
// PATCH /api/admin/vendors/bank { shop_id, verified }
//        — flip the verified flag on the shop's bank record

import { NextRequest } from "next/server";
import { getSupabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/admin";
import { isValidUuid, safeParseJson } from "@/lib/upload-security";
import { syncShopVendor } from "@/lib/vendor-settlement";

export async function GET(req: NextRequest) {
  const gate = await requireAdmin();
  if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });

  const supabase = getSupabase();
  const shopId = req.nextUrl.searchParams.get("shopId");

  if (shopId) {
    if (!isValidUuid(shopId)) {
      return Response.json({ error: "Invalid shopId" }, { status: 400 });
    }
    const { data, error } = await supabase
      .from("vendor_bank_details")
      .select("*")
      .eq("shop_id", shopId)
      .maybeSingle();
    if (error) {
      console.error("[admin/vendors/bank] GET one failed:", error);
      return Response.json({ error: "Failed to load bank details" }, { status: 500 });
    }
    if (!data) return Response.json({ error: "Not found" }, { status: 404 });
    return Response.json({ bank: data });
  }

  const { data: banks, error } = await supabase
    .from("vendor_bank_details")
    .select("shop_id, account_holder_name, account_number, ifsc_code, bank_name, branch, upi_id, pan, verified, cashfree_status, cashfree_status_reason, created_at, updated_at")
    .order("updated_at", { ascending: false });
  if (error) {
    console.error("[admin/vendors/bank] GET list failed:", error);
    return Response.json({ error: "Failed to load bank details" }, { status: 500 });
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
      account_number: b.account_number,
      ifsc_code: b.ifsc_code,
      bank_name: b.bank_name,
      branch: b.branch,
      upi_id: b.upi_id,
      pan: b.pan ? `••••••${String(b.pan).slice(-4)}` : null,
      cashfree_status: b.cashfree_status,
      cashfree_status_reason: b.cashfree_status_reason,
      verified: b.verified,
      created_at: b.created_at,
      updated_at: b.updated_at,
    };
  });

  return Response.json({ banks: rows });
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
    return Response.json({ cashfree_status });
  }
  if (!isValidUuid(body.shop_id) || typeof body.verified !== "boolean") {
    return Response.json({ error: "Valid shop_id (UUID) and verified (boolean) are required" }, { status: 400 });
  }

  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("vendor_bank_details")
    .update({ verified: body.verified, updated_at: new Date().toISOString() })
    .eq("shop_id", body.shop_id)
    .select()
    .single();

  if (error) {
    console.error("[admin/vendors/bank] PATCH failed:", error);
    return Response.json({ error: "Failed to update bank verification" }, { status: 500 });
  }
  return Response.json({ bank: data });
}
