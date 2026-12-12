import { getSupabase } from "@/lib/supabase";
import { createRefund, fetchRefund, refundIdForOrder, splitVendorOfOrder, verifyWebhookPaymentAmountAndCurrency } from "@/lib/cashfree";
import { refundFailedJob } from "@/lib/refunds";
import { broadcastToKiosk } from "@/lib/kiosk-broadcast";
import { advanceVirtualJob, isVirtualShop } from "@/lib/virtual-print";
import { isValidUuid } from "@/lib/upload-security";
import { after } from "next/server";

export interface PaymentSuccessEvent {
  payment?: {
    cf_payment_id?: string | number;
    payment_status?: string;
    payment_amount?: unknown;
    payment_currency?: unknown;
  };
  order?: { order_id?: string; order_tags?: { job_id?: string; split_vendor_id?: string } | null };
}

export type PaymentSuccessResult = { status: number; body: Record<string, unknown> };

const PAYABLE = ["priced", "awaiting_payment", "payment_failed"];
const PAID_OR_LATER = ["paid", "dispatched", "awaiting_release", "released", "printing", "printed", "refunded"];
// print_failed after payment is already refunded (or being refunded) by the failure path.
const HANDLED = [...PAID_OR_LATER, "print_failed"];
const ok = (extra: Record<string, unknown> = {}): PaymentSuccessResult => ({ status: 200, body: { ok: true, ...extra } });
const fail = (status: number, error: string): PaymentSuccessResult => ({ status, body: { error } });

/** Job id for an order: trusted signed webhook tag first, then the id embedded in `job_<32 hex>_<ts>`. */
export function jobIdFromOrder(orderId: string, tagJobId?: string | null): string | null {
  const m = /^job_([0-9a-f]{32})_/.exec(orderId);
  const h = m?.[1];
  const embedded = h ? `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}` : null;
  if (tagJobId && isValidUuid(tagJobId)) {
    // Our order ids embed the job id: a tag pointing at a different job is not trusted.
    return embedded && embedded !== tagJobId.toLowerCase() ? null : tagJobId;
  }
  return embedded;
}

/** The order's split vendor: from the signed webhook tags, or read back from Cashfree when tags are missing. */
async function splitVendorForPaidOrder(orderId: string, tags: { split_vendor_id?: string } | null | undefined) {
  if (tags) return typeof tags.split_vendor_id === "string" && tags.split_vendor_id.trim() ? tags.split_vendor_id.trim() : null;
  return splitVendorOfOrder(orderId);
}

/**
 * Refunds a captured payment that no print job will use (an order superseded by a retry,
 * or a payment that arrived for a job that can no longer print). Idempotent: Cashfree
 * rejects a second refund with the same id, which we then treat as already refunded.
 */
export async function refundUnusedOrder(orderId: string, jobId: string, amountPaise: number): Promise<boolean> {
  try {
    const refund = await createRefund(orderId, amountPaise, jobId);
    console.error("[webhook] refunded unused payment", { orderId, jobId, refundStatus: refund.status });
    return true;
  } catch (error) {
    try {
      if ((await fetchRefund(orderId, refundIdForOrder(orderId))) ?? (await fetchRefund(orderId, jobId))) return true;
    } catch {
      // fall through to the manual-refund alert
    }
    console.error("[webhook] COULD NOT REFUND unused payment - refund manually in Cashfree", { orderId, jobId, error });
    return false;
  }
}

export async function handlePaymentSuccess(event: PaymentSuccessEvent): Promise<PaymentSuccessResult> {
  const payment = event.payment;
  const orderId = event.order?.order_id;
  if (!payment || !orderId || payment.payment_status !== "SUCCESS") return ok();

  const paymentId = String(payment.cf_payment_id);
  const supabase = getSupabase();
  const columns = "id, status, shop_id, price_paise, file_path, razorpay_order_id";

  let { data: job } = await supabase.from("print_jobs").select(columns).eq("razorpay_order_id", orderId).maybeSingle();
  const matchedByOrder = !!job;

  if (!job) {
    // The customer retried checkout (new order id) but paid the earlier order.
    const jobId = jobIdFromOrder(orderId, event.order?.order_tags?.job_id);
    if (jobId) {
      ({ data: job } = await supabase.from("print_jobs").select(columns).eq("id", jobId).maybeSingle());
    }
  }

  if (!job) {
    console.error("[webhook] payment for an unknown order - check Cashfree manually", { orderId });
    return ok();
  }

  const amountCheck = verifyWebhookPaymentAmountAndCurrency(payment, Number(job.price_paise));
  if (!amountCheck.ok) {
    console.error("[webhook] payment verification failed", { jobId: job.id, orderId, reason: amountCheck.reason });
    return fail(400, amountCheck.reason);
  }

  if (matchedByOrder && HANDLED.includes(job.status)) {
    // Already handled; make sure the payment row is captured too (covers a half-finished earlier delivery).
    await supabase
      .from("payments")
      .update({ razorpay_payment_id: paymentId, status: "captured" })
      .eq("razorpay_order_id", orderId)
      .in("status", ["pending", "failed"]);
    return ok();
  }

  if (!matchedByOrder && !PAYABLE.includes(job.status)) {
    // A different order already paid this job (or it can no longer print): this payment is a duplicate.
    const refunded = await refundUnusedOrder(orderId, job.id, Number(job.price_paise));
    return refunded ? ok({ refunded: true }) : fail(503, "Refund pending; will retry");
  }

  let splitVendorId: string | null;
  try {
    splitVendorId = await splitVendorForPaidOrder(orderId, event.order?.order_tags);
  } catch {
    // Without knowing the split we could pay the vendor twice (split + manual); let Cashfree retry.
    return fail(503, "Could not read order split; will retry");
  }

  // Dispatch first (this is the idempotent guard), adopting this order if it superseded the stored one.
  const { data: dispatched, error: dispatchError } = await supabase
    .from("print_jobs")
    .update({
      status: "dispatched",
      razorpay_order_id: orderId,
      // From the signed webhook's order tags: this order's money settles to the vendor via Cashfree.
      split_vendor_id: splitVendorId,
      updated_at: new Date().toISOString(),
    })
    .eq("id", job.id)
    .in("status", PAYABLE)
    .select("id")
    .maybeSingle();
  if (dispatchError) return fail(503, "Dispatch failed");

  if (!dispatched) {
    // Not payable any more: expired, cancelled, failed or paid by a concurrent delivery.
    const { data: current } = await supabase.from("print_jobs").select("status").eq("id", job.id).maybeSingle();
    if (current && HANDLED.includes(current.status)) return ok();

    await supabase
      .from("payments")
      .upsert(
        { print_job_id: job.id, razorpay_order_id: orderId, razorpay_payment_id: paymentId, amount_paise: job.price_paise, status: "captured", payment_method: "online" },
        { onConflict: "print_job_id" }
      );
    const { data: failed } = await supabase
      .from("print_jobs")
      .update({ status: "print_failed", razorpay_order_id: orderId, failure_reason: "Payment arrived after the order could no longer be printed." })
      .eq("id", job.id)
      .eq("status", current?.status ?? job.status)
      .select("id, razorpay_order_id, price_paise")
      .maybeSingle();
    if (failed) await refundFailedJob(failed);
    return ok({ refunded: true });
  }

  const { error: paymentError } = await supabase
    .from("payments")
    .upsert(
      { print_job_id: job.id, razorpay_order_id: orderId, razorpay_payment_id: paymentId, amount_paise: job.price_paise, status: "captured", payment_method: "online" },
      { onConflict: "print_job_id" }
    );
  if (paymentError) {
    // The job is already dispatched; a retry of this webhook repairs the payment row (see the "already handled" branch).
    console.error("[webhook] payment row update failed after dispatch", { jobId: job.id, orderId, paymentError });
    return fail(503, "Payment record unavailable");
  }

  const fileName = (job.file_path as string | null)?.split("/").pop()?.replace(/^\d+_/, "");
  await broadcastToKiosk(job.shop_id, {
    type: "payment:success",
    jobId: job.id,
    amountPaise: job.price_paise ?? 0,
    fileName,
    sentAt: new Date().toISOString(),
  });

  // Virtual-mode shops have no real printer: advance the job on a timer. Real shops let the agent drive.
  if (await isVirtualShop(job.shop_id)) {
    after(() => advanceVirtualJob(job.id));
  }
  return ok();
}
