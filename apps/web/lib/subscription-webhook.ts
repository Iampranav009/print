// Cashfree webhook handling for vendor subscription orders (order ids start with "sub_").
// Print-job orders never reach this file and sub_ orders never reach the print-job code.

import { getSupabase } from "@/lib/supabase";
import { isValidUuid } from "@/lib/upload-security";
import { verifyWebhookPaymentAmountAndCurrency } from "@/lib/cashfree";
import { isPlanId } from "@/lib/plans";
import { DAY_MS } from "@/lib/subscription";
import { logSubscriptionEvent } from "@/lib/subscription-server";

export const SUBSCRIPTION_ORDER_PREFIX = "sub_";

export interface SubscriptionWebhookData {
  payment?: {
    cf_payment_id?: string | number;
    payment_amount?: unknown;
    payment_currency?: unknown;
  };
  order?: { order_id?: string; order_tags?: { subscription_order_id?: string; job_id?: string } | null };
}

interface OrderRow {
  id: string;
  shop_id: string;
  plan: string;
  amount_paise: number;
  period_days: number;
  status: string;
}

type Result = { status: number; body: Record<string, unknown> };
const ok = (extra: Record<string, unknown> = {}): Result => ({ status: 200, body: { ok: true, ...extra } });

async function findOrder(data: SubscriptionWebhookData): Promise<OrderRow | null> {
  const supabase = getSupabase();
  const cols = "id, shop_id, plan, amount_paise, period_days, status";
  const orderId = data.order?.order_id;
  if (orderId) {
    const { data: byCf } = await supabase.from("subscription_orders").select(cols).eq("cf_order_id", orderId).maybeSingle();
    if (byCf) return byCf as OrderRow;
  }
  // Fallback when we crashed before saving cf_order_id: the order carries our row id as a tag.
  const tag = data.order?.order_tags?.subscription_order_id;
  if (typeof tag === "string" && isValidUuid(tag)) {
    const { data: byTag } = await supabase.from("subscription_orders").select(cols).eq("id", tag).maybeSingle();
    if (byTag) return byTag as OrderRow;
  }
  return null;
}

export async function handleSubscriptionPaymentSuccess(data: SubscriptionWebhookData): Promise<Result> {
  const supabase = getSupabase();
  const orderId = data.order?.order_id;
  const order = await findOrder(data);
  if (!order) {
    console.error("[webhook] unknown subscription order", { orderId });
    return ok({ ignored: true });
  }
  if (order.status === "paid") return ok({ duplicate: true });
  if (!isPlanId(order.plan)) return { status: 400, body: { error: "Invalid plan on order" } };

  const check = verifyWebhookPaymentAmountAndCurrency(data.payment ?? {}, Number(order.amount_paise));
  if (!check.ok) {
    console.error("[webhook] subscription payment verification failed", { orderId, reason: check.reason });
    return { status: 400, body: { error: check.reason } };
  }

  const now = new Date();
  // Claim the order first: a second delivery finds nothing to claim and does nothing.
  const { data: claimed } = await supabase
    .from("subscription_orders")
    .update({ status: "paid", paid_at: now.toISOString() })
    .eq("id", order.id)
    .in("status", ["pending", "failed"])
    .select("id")
    .maybeSingle();
  if (!claimed) return ok({ duplicate: true });

  const { data: shop } = await supabase
    .from("shops")
    .select("plan, plan_period_start, plan_period_end")
    .eq("id", order.shop_id)
    .maybeSingle();

  const currentEnd = shop?.plan_period_end ? Date.parse(shop.plan_period_end) : NaN;
  // Same plan still active: renewal extends from the current end. Anything else starts now.
  const extend = shop?.plan === order.plan && Number.isFinite(currentEnd) && currentEnd > now.getTime();
  const startMs = extend ? currentEnd : now.getTime();
  const endIso = new Date(startMs + order.period_days * DAY_MS).toISOString();

  const { error: shopErr } = await supabase
    .from("shops")
    .update({ plan: order.plan, plan_period_start: new Date(startMs).toISOString(), plan_period_end: endIso })
    .eq("id", order.shop_id);
  if (shopErr) {
    console.error("[webhook] subscription shop update failed", shopErr);
    // Release the claim so Cashfree's retry can activate the plan.
    await supabase.from("subscription_orders").update({ status: "pending", paid_at: null }).eq("id", order.id);
    return { status: 500, body: { error: "Could not activate plan" } };
  }

  await logSubscriptionEvent(supabase, order.shop_id, "plan_paid", null, {
    order_id: orderId,
    plan: order.plan,
    amount_paise: order.amount_paise,
    cf_payment_id: data.payment?.cf_payment_id ?? null,
    renewal: extend,
    period_end: endIso,
  });
  return ok({ activated: true });
}

export async function handleSubscriptionPaymentFailed(data: SubscriptionWebhookData): Promise<Result> {
  const order = await findOrder(data);
  if (order) {
    await getSupabase()
      .from("subscription_orders")
      .update({ status: "failed" })
      .eq("id", order.id)
      .eq("status", "pending");
  }
  return ok();
}
