// POST /api/vendor/subscription/checkout { plan } — creates a pending order + Cashfree order.
// The plan is activated ONLY by the Cashfree webhook (order ids starting sub_).
import { NextRequest } from "next/server";
import { getSupabase } from "@/lib/supabase";
import { createSubscriptionOrder, isCashfreeProduction } from "@/lib/cashfree";
import { PLANS, isPlanId } from "@/lib/plans";
import { safeParseJson } from "@/lib/upload-security";
import { getOwnerShop } from "@/lib/subscription-server";

export async function POST(req: NextRequest) {
  const gate = await getOwnerShop();
  if (!gate.ok) return gate.response;
  const { shop, user } = gate;

  const parsed = await safeParseJson<{ plan?: unknown }>(req);
  if (!parsed.ok) return parsed.response;
  const plan = parsed.data.plan;
  if (!isPlanId(plan)) return Response.json({ error: "plan must be plus or pro" }, { status: 400 });

  if (shop.virtual_mode && isCashfreeProduction()) {
    return Response.json(
      { error: "Real-money online payments are disabled while test mode is active." },
      { status: 403 }
    );
  }

  const supabase = getSupabase();
  const def = PLANS[plan];
  const { data: row, error: insertErr } = await supabase
    .from("subscription_orders")
    .insert({ shop_id: shop.id, plan, amount_paise: def.price_paise, period_days: def.period_days, status: "pending" })
    .select("id")
    .single();
  if (insertErr || !row) {
    console.error("[vendor/subscription] order insert failed:", insertErr);
    return Response.json({ error: "Could not create the order" }, { status: 500 });
  }

  try {
    const order = await createSubscriptionOrder(shop.id, row.id, def.price_paise, {
      phone: shop.contact_phone,
      email: shop.contact_email ?? user.email,
      name: shop.name,
    });
    const { error: updErr } = await supabase
      .from("subscription_orders")
      .update({ cf_order_id: order.orderId })
      .eq("id", row.id);
    if (updErr) throw new Error("Could not save the order id");
    return Response.json({
      orderId: order.orderId,
      paymentSessionId: order.paymentSessionId,
      cashfreeMode: isCashfreeProduction() ? "production" : "sandbox",
      amount: def.price_paise,
    });
  } catch (err) {
    console.error("[vendor/subscription] checkout failed:", err);
    await supabase.from("subscription_orders").update({ status: "failed" }).eq("id", row.id).eq("status", "pending");
    return Response.json({ error: "Could not start checkout. Please try again." }, { status: 502 });
  }
}
