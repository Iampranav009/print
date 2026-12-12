// PATCH /api/admin/vendors/[shopId]/payouts { hold: boolean, reason?: string }
// Holds or resumes all money to a vendor: new orders stop splitting to them (money stays with
// HIMMER), manual payouts are refused, and the Cashfree vendor is blocked so unsettled split
// money stops settling.

import { NextRequest } from "next/server";
import { getSupabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/admin";
import { isValidUuid, safeParseJson } from "@/lib/upload-security";
import { setVendorActive } from "@/lib/cashfree";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ shopId: string }> }) {
  const gate = await requireAdmin();
  if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });

  const { shopId } = await params;
  if (!isValidUuid(shopId)) return Response.json({ error: "Invalid shop id" }, { status: 400 });

  const parsed = await safeParseJson<{ hold?: unknown; reason?: unknown }>(req);
  if (!parsed.ok) return parsed.response;
  const { hold, reason } = parsed.data;
  if (typeof hold !== "boolean") return Response.json({ error: "hold (boolean) is required" }, { status: 400 });
  const reasonText = typeof reason === "string" ? reason.trim().slice(0, 500) : "";
  if (hold && !reasonText) return Response.json({ error: "A reason is required to hold payments" }, { status: 400 });

  const supabase = getSupabase();
  const { data: shop, error } = await supabase
    .from("shops")
    .update(
      hold
        ? { payouts_on_hold: true, payouts_hold_reason: reasonText, payouts_held_at: new Date().toISOString(), payouts_held_by: gate.user!.id }
        : { payouts_on_hold: false, payouts_hold_reason: null, payouts_held_at: null, payouts_held_by: null }
    )
    .eq("id", shopId)
    .select("id, payouts_on_hold, payouts_hold_reason, payouts_held_at")
    .maybeSingle();
  if (error) return Response.json({ error: "Failed to update payouts" }, { status: 500 });
  if (!shop) return Response.json({ error: "Vendor not found" }, { status: 404 });
  console.warn("[admin/vendors/payouts]", hold ? "HOLD" : "RESUME", { shopId, by: gate.user!.email, reason: reasonText });

  // Only touch Cashfree for a vendor it validated (ACTIVE) or that we blocked earlier.
  const { data: bank } = await supabase
    .from("vendor_bank_details")
    .select("cashfree_vendor_id, cashfree_status")
    .eq("shop_id", shopId)
    .maybeSingle();
  let cashfree: { status: string | null; error: string | null } = { status: bank?.cashfree_status ?? null, error: null };
  const relevant = hold ? bank?.cashfree_status === "ACTIVE" : bank?.cashfree_status === "BLOCKED";
  if (bank?.cashfree_vendor_id && relevant) {
    try {
      const status = await setVendorActive(bank.cashfree_vendor_id, !hold);
      await supabase.from("vendor_bank_details").update({ cashfree_status: status, cashfree_synced_at: new Date().toISOString() }).eq("shop_id", shopId);
      cashfree = { status, error: null };
    } catch (err) {
      console.error("[admin/vendors/payouts] Cashfree vendor update failed", { shopId, message: err instanceof Error ? err.message : "unknown" });
      cashfree = {
        status: bank.cashfree_status,
        error: hold
          ? "New orders are held, but Cashfree refused to block the vendor: money already split may still settle. Block it in the Cashfree dashboard."
          : "Payouts resumed here, but Cashfree refused to re-activate the vendor. Activate it in the Cashfree dashboard.",
      };
    }
  }

  return Response.json({ shop, cashfree });
}
