import { getSupabase } from "@/lib/supabase";
import {
  isWebhookTimestampFresh,
  mapRefundStatus,
  setVendorActive,
  verifyWebhookSignature,
} from "@/lib/cashfree";
import { broadcastToKiosk } from "@/lib/kiosk-broadcast";
import { handlePaymentSuccess } from "@/lib/payment-success";
import {
  SUBSCRIPTION_ORDER_PREFIX,
  handleSubscriptionPaymentFailed,
  handleSubscriptionPaymentSuccess,
} from "@/lib/subscription-webhook";
import { NextRequest } from "next/server";

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const signature = req.headers.get("x-webhook-signature");
  const timestamp = req.headers.get("x-webhook-timestamp");

  if (!signature || !timestamp || !/^\d+$/.test(timestamp)) {
    return Response.json({ error: "Missing or invalid signature headers" }, { status: 400 });
  }

  let valid: boolean;
  try {
    valid = verifyWebhookSignature(rawBody, signature, timestamp);
  } catch {
    return Response.json({ error: "Verification error" }, { status: 500 });
  }

  if (!valid) {
    return Response.json({ error: "Invalid signature" }, { status: 401 });
  }

  let event: {
    type?: string;
    data?: {
      refund?: { refund_id?: string; refund_status?: string };
      payment?: {
        cf_payment_id?: string | number;
        payment_status?: string;
        payment_amount?: unknown;
        payment_currency?: unknown;
        payment_message?: string;
      };
      order?: { order_id?: string; order_tags?: { job_id?: string; split_vendor_id?: string } | null };
      merchant_vendor_id?: string;
      updated_status?: string;
      error_details?: { error_description?: string };
    };
  };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return Response.json({ error: "Invalid JSON payload" }, { status: 400 });
  }
  const eventType = event.type;

  if (eventType === "VENDOR_STATUS_UPDATE") {
    // Only vendor status is replay-sensitive; payment/refund handlers are idempotent, and an age
    // limit there would drop Cashfree's delayed retries and leave paid jobs undispatched.
    if (!isWebhookTimestampFresh(timestamp)) {
      return Response.json({ error: "Stale webhook timestamp" }, { status: 401 });
    }
    const vendorId = event.data?.merchant_vendor_id;
    const status = event.data?.updated_status;
    if (typeof vendorId === "string" && typeof status === "string") {
      const rawTs = Number(timestamp);
      const eventMs = rawTs < 1e12 ? rawTs * 1000 : rawTs;
      const eventIso = new Date(eventMs).toISOString();
      const supabase = getSupabase();

      const { data: bank } = await supabase
        .from("vendor_bank_details")
        .select("shop_id, cashfree_synced_at")
        .eq("cashfree_vendor_id", vendorId)
        .maybeSingle();

      if (bank) {
        if (bank.cashfree_synced_at && Date.parse(bank.cashfree_synced_at) > eventMs) {
          return Response.json({ ok: true, ignored: "stale_event" });
        }

        const { data: shop } = await supabase
          .from("shops")
          .select("payouts_on_hold")
          .eq("id", bank.shop_id)
          .maybeSingle();

        if (shop?.payouts_on_hold && status === "ACTIVE") {
          await setVendorActive(vendorId, false).catch(() => {});
          const { error } = await supabase
            .from("vendor_bank_details")
            .update({ cashfree_status: "BLOCKED", cashfree_synced_at: eventIso })
            .eq("cashfree_vendor_id", vendorId);
          if (error) return Response.json({ error: "Could not save vendor status" }, { status: 503 });
          return Response.json({ ok: true, blocked_by_hold: true });
        }

        // Cashfree's own account validation passing is the bank verification (unless held).
        const { error } = await supabase
          .from("vendor_bank_details")
          .update({
            cashfree_status: status,
            cashfree_synced_at: eventIso,
            ...(status === "ACTIVE" ? { verified: true } : {}),
          })
          .eq("cashfree_vendor_id", vendorId);
        if (error) return Response.json({ error: "Could not save vendor status" }, { status: 503 });
      }
    }
    return Response.json({ ok: true });
  }

  if (eventType === "REFUND_STATUS_WEBHOOK") {
    const refund = event.data?.refund;
    if (refund?.refund_id) {
      const refundStatus = mapRefundStatus(refund.refund_status);
      const supabase = getSupabase();
      // A late or replayed event never moves a refund backwards (processed stays processed, pending never overwrites failed).
      const { data: payment } = await supabase.from("payments")
        .update({ refund_status: refundStatus })
        .eq("refund_id", refund.refund_id)
        .or(refundStatus === "pending"
          ? "refund_status.is.null,refund_status.eq.pending"
          : "refund_status.is.null,refund_status.neq.processed")
        .select("print_job_id")
        .maybeSingle();
      if (payment && refundStatus === "processed") {
        await supabase
          .from("payments")
          .update({ status: "refunded" })
          .eq("print_job_id", payment.print_job_id)
          .neq("status", "refunded");
        await supabase.from("print_jobs")
          .update({ status: "refunded" })
          .eq("id", payment.print_job_id)
          .eq("status", "print_failed");
      }
    }
    return Response.json({ ok: true });
  }

  // Vendor subscription orders (sub_...) are handled on their own and never touch print jobs.
  const webhookOrderId = event.data?.order?.order_id;
  if (typeof webhookOrderId === "string" && webhookOrderId.startsWith(SUBSCRIPTION_ORDER_PREFIX)) {
    if (eventType === "PAYMENT_SUCCESS_WEBHOOK") {
      const result = await handleSubscriptionPaymentSuccess(event.data ?? {});
      return Response.json(result.body, { status: result.status });
    }
    if (eventType === "PAYMENT_FAILED_WEBHOOK") {
      const result = await handleSubscriptionPaymentFailed(event.data ?? {});
      return Response.json(result.body, { status: result.status });
    }
    return Response.json({ ok: true });
  }

  if (eventType === "PAYMENT_SUCCESS_WEBHOOK") {
    const result = await handlePaymentSuccess(event.data ?? {});
    return Response.json(result.body, { status: result.status });
  }

  if (eventType === "PAYMENT_FAILED_WEBHOOK") {
    const orderId = event.data?.order?.order_id as string | undefined;
    if (orderId) {
      const supabase = getSupabase();

      await supabase
        .from("payments")
        .update({ status: "failed" })
        .eq("razorpay_order_id", orderId)
        .eq("status", "pending");

      const { data: job } = await supabase
        .from("print_jobs")
        .update({
          status: "payment_failed",
          updated_at: new Date().toISOString(),
        })
        .eq("razorpay_order_id", orderId)
        .in("status", ["priced", "awaiting_payment"])
        .select("id, shop_id")
        .maybeSingle();

      // Only tell the kiosk when this event actually failed the job (not a replay or a stale order).
      if (job) {
        await broadcastToKiosk(job.shop_id, {
          type: "payment:failed",
          jobId: job.id,
          reason: event.data?.error_details?.error_description ?? event.data?.payment?.payment_message ?? "Payment was rejected",
          sentAt: new Date().toISOString(),
        });
      }
    }
  }

  return Response.json({ ok: true });
}
