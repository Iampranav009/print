// GET  /api/vendor/payouts — list payout requests for the signed-in vendor's shop
// POST /api/vendor/payouts — create a new payout request for the shop
//
// Platform fee is read once from shops.commission_rate (currently 0 by default)
// and deducted at request time against gross online collections.

import { NextRequest } from "next/server";
import { createClient as createServerSupabase } from "@/lib/supabase/server";
import { getSupabase } from "@/lib/supabase";
import { getVendorPayoutBalance } from "@/lib/payout-balance";

async function getVendorShop() {
  const authed = await createServerSupabase();
  const { data: { user } } = await authed.auth.getUser();
  if (!user) return { user: null, shop: null, error: "Unauthorized" as const, status: 401 };

  const supabase = getSupabase();
  const { data: shop } = await supabase
    .from("shops")
    .select("id, name, virtual_mode")
    .eq("owner_id", user.id)
    .maybeSingle();
  if (!shop) return { user, shop: null, error: "No shop" as const, status: 404 };
  return { user, shop, error: null, status: 200 };
}

export async function GET() {
  const gate = await getVendorShop();
  if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });

  const supabase = getSupabase();

  try {
    const balance = await getVendorPayoutBalance(supabase, gate.shop!.id);
    return Response.json({
      shop_id: gate.shop!.id,
      ...balance,
    });
  } catch (err) {
    console.error("[vendor/payouts] GET failed:", err);
    return Response.json({ error: "Could not load payout balance" }, { status: 500 });
  }
}

interface CreateBody {
  amount_paise?: unknown;
  note?: unknown;
}

export async function POST(req: NextRequest) {
  const gate = await getVendorShop();
  if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });

  if (gate.shop!.virtual_mode) {
    return Response.json(
      { error: "Payouts are disabled while test mode is active" },
      { status: 403 }
    );
  }

  let body: CreateBody;
  try {
    body = (await req.json()) as CreateBody;
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const amount = body.amount_paise;
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount <= 0) {
    return Response.json(
      { error: "amount_paise must be a positive safe integer" },
      { status: 400 }
    );
  }

  const note =
    typeof body.note === "string" && body.note.trim().length > 0
      ? body.note.trim().slice(0, 500)
      : null;

  const supabase = getSupabase();

  let balance: Awaited<ReturnType<typeof getVendorPayoutBalance>>;
  try {
    balance = await getVendorPayoutBalance(supabase, gate.shop!.id);
  } catch (err) {
    console.error("[vendor/payouts] balance check failed:", err);
    return Response.json({ error: "Could not verify payout balance" }, { status: 500 });
  }

  if (balance.payouts_on_hold) {
    return Response.json({ error: "Payouts are paused by HIMMER. Contact support." }, { status: 403 });
  }
  if (!balance.has_bank) {
    return Response.json(
      { error: "Add payout details before requesting a payout" },
      { status: 400 }
    );
  }
  if (!balance.bank_verified) {
    return Response.json(
      { error: "Payout details are pending admin verification — payouts unlock once verified" },
      { status: 403 }
    );
  }
  if (amount > balance.available_paise) {
    return Response.json(
      {
        error: "Requested amount exceeds available balance",
        available_paise: balance.available_paise,
      },
      { status: 400 }
    );
  }

  const { data, error } = await supabase.rpc("create_vendor_payout_request", {
    p_shop_id: gate.shop!.id,
    p_requested_by: gate.user!.id,
    p_amount_paise: amount,
    p_note: note,
  });

  if (error) {
    const msg = error.message || "";
    if (msg.includes("INSUFFICIENT_BALANCE")) {
      return Response.json(
        { error: "Requested amount exceeds available balance" },
        { status: 409 }
      );
    }
    if (msg.includes("BANK_NOT_FOUND")) {
      return Response.json(
        { error: "Add payout details before requesting a payout" },
        { status: 400 }
      );
    }
    if (msg.includes("PAYOUTS_ON_HOLD")) {
      return Response.json(
        { error: "Payouts are paused by HIMMER. Contact support." },
        { status: 403 }
      );
    }
    if (msg.includes("VIRTUAL_MODE_BLOCKED")) {
      return Response.json(
        { error: "Payouts are disabled while test mode is active" },
        { status: 403 }
      );
    }
    if (msg.includes("BANK_NOT_VERIFIED")) {
      return Response.json(
        { error: "Payout details are pending admin verification — payouts unlock once verified" },
        { status: 403 }
      );
    }
    if (msg.includes("INVALID_AMOUNT")) {
      return Response.json(
        { error: "amount_paise must be a positive safe integer" },
        { status: 400 }
      );
    }
    console.error("[vendor/payouts] RPC failed:", error);
    return Response.json({ error: "Could not create payout request" }, { status: 500 });
  }

  return Response.json({ request: data });
}
