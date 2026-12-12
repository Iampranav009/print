import type { SupabaseClient } from "@supabase/supabase-js";
import { upsertVendor, vendorIdForShop } from "@/lib/cashfree";

/**
 * Registers/updates the shop as a Cashfree Easy Split vendor from its saved payout details.
 * Never throws: a Cashfree failure is stored as SYNC_FAILED so the admin can retry, and the
 * shop keeps the manual payout path meanwhile.
 */
export async function syncShopVendor(supabase: SupabaseClient, shopId: string, email: string | null) {
  const { data: shop } = await supabase.from("shops").select("owner_id, payouts_on_hold").eq("id", shopId).maybeSingle();
  const [{ data: bank }, { data: profile }] = await Promise.all([
    supabase
      .from("vendor_bank_details")
      .select("upi_id, pan, account_holder_name, account_number, ifsc_code")
      .eq("shop_id", shopId)
      .maybeSingle(),
    shop?.owner_id
      ? supabase.from("vendor_profiles").select("full_name, phone").eq("user_id", shop.owner_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  let ownerEmail = email;
  if (!ownerEmail && shop?.owner_id) {
    const { data } = await supabase.auth.admin.getUserById(shop.owner_id);
    ownerEmail = data.user?.email ?? null;
  }

  const now = new Date().toISOString();
  const save = (cashfree_status: string, cashfree_status_reason: string | null) =>
    supabase
      .from("vendor_bank_details")
      .update({ cashfree_vendor_id: vendorIdForShop(shopId), cashfree_status, cashfree_status_reason, cashfree_synced_at: now })
      .eq("shop_id", shopId);

  if (!bank?.pan || !bank.upi_id || !profile?.full_name || !profile.phone || !ownerEmail) {
    await save("SYNC_FAILED", "Missing PAN, UPI, name, phone or email");
    return "SYNC_FAILED";
  }

  try {
    const status = await upsertVendor(
      shopId,
      {
        name: profile.full_name,
        email: ownerEmail,
        phone: profile.phone,
        pan: bank.pan,
        upiId: bank.upi_id,
        accountHolder: bank.account_holder_name,
        accountNumber: bank.account_number,
        ifsc: bank.ifsc_code,
      },
      shop?.payouts_on_hold ? "BLOCKED" : "ACTIVE"
    );
    await save(status, null);
    return status;
  } catch (error) {
    console.error("[vendor-settlement] Cashfree vendor sync failed", { shopId, message: error instanceof Error ? error.message : "unknown" });
    await save("SYNC_FAILED", error instanceof Error ? error.message.slice(0, 300) : "Cashfree error");
    return "SYNC_FAILED";
  }
}

/** The Cashfree vendor to split this shop's next order to, or null to keep the money with HIMMER. */
export async function splitVendorForShop(supabase: SupabaseClient, shopId: string): Promise<string | null> {
  const [{ data: shop }, { data: bank }] = await Promise.all([
    supabase.from("shops").select("payouts_on_hold, virtual_mode").eq("id", shopId).maybeSingle(),
    supabase.from("vendor_bank_details").select("cashfree_vendor_id, cashfree_status, verified").eq("shop_id", shopId).maybeSingle(),
  ]);
  return pickSplitVendor(shop, bank);
}

export function pickSplitVendor(
  shop: { payouts_on_hold?: boolean | null; virtual_mode?: boolean | null } | null,
  bank: { cashfree_vendor_id?: string | null; cashfree_status?: string | null; verified?: boolean | null } | null
): string | null {
  if (!shop || shop.payouts_on_hold || shop.virtual_mode) return null;
  if (!bank || bank.verified !== true || bank.cashfree_status !== "ACTIVE" || !bank.cashfree_vendor_id) {
    return null;
  }
  return bank.cashfree_vendor_id;
}
