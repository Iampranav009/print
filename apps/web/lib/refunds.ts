import { getSupabase } from "@/lib/supabase";
import { createRefund, fetchRefund, refundIdForOrder, type RefundStatus } from "@/lib/cashfree";

interface FailedJob {
  id: string;
  razorpay_order_id: string | null;
  price_paise: number;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 4xx answers (except 429) will not change on retry; network errors, 5xx and 429 might. */
function isTransient(error: unknown): boolean {
  const code = /\((\d{3})\)/.exec(error instanceof Error ? error.message : "")?.[1];
  return !code || code === "429" || code.startsWith("5");
}

/**
 * Asks Cashfree for the refund. Our refund_id is the job id, so a refund that was already
 * created (our earlier DB write failed) is found and adopted instead of being reported as failed.
 */
async function requestRefund(orderId: string, amountPaise: number, jobId: string) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await createRefund(orderId, amountPaise, jobId);
    } catch (error) {
      lastError = error;
      try {
        const existing = (await fetchRefund(orderId, refundIdForOrder(orderId))) ?? (await fetchRefund(orderId, jobId));
        if (existing) return existing;
      } catch {
        // fall through to the retry decision
      }
      if (!isTransient(error)) break;
      await wait(600);
    }
  }
  throw lastError;
}

/**
 * Refunds the captured online payment of a job already marked print_failed.
 * Cash jobs (no order id) are settled at the counter, so they return null.
 */
export async function refundFailedJob(job: FailedJob): Promise<RefundStatus | null> {
  if (!job.razorpay_order_id) return null;
  const supabase = getSupabase();
  try {
    const { data: payment } = await supabase
      .from("payments")
      .select("razorpay_payment_id")
      .eq("razorpay_order_id", job.razorpay_order_id)
      .eq("status", "captured")
      .maybeSingle();

    if (!payment?.razorpay_payment_id) {
      console.error("[refund] Captured payment not found for failed job", { jobId: job.id });
      return null;
    }

    const refund = await requestRefund(job.razorpay_order_id, job.price_paise, job.id);
    const { error: saveError } = await supabase
      .from("payments")
      .update({
        refund_id: refund.id,
        refund_status: refund.status,
        ...(refund.status === "processed" ? { status: "refunded" } : {}),
      })
      .eq("razorpay_order_id", job.razorpay_order_id);
    if (saveError) throw saveError;

    if (refund.status === "processed") {
      await supabase.from("print_jobs").update({ status: "refunded" }).eq("id", job.id).eq("status", "print_failed");
    }
    return refund.status;
  } catch (error) {
    console.error("[refund] Could not initiate refund", { jobId: job.id, error });
    await supabase.from("payments").update({ refund_status: "failed" }).eq("razorpay_order_id", job.razorpay_order_id);
    return null;
  }
}

interface StuckRefund {
  print_job_id: string;
  razorpay_order_id: string | null;
  refund_id: string | null;
  refund_status: string | null;
  print_jobs: { price_paise: number } | { price_paise: number }[] | null;
}

/**
 * Safety net for refunds that did not complete the moment a print failed: starts any refund that
 * never started or errored, and refreshes ones still pending at Cashfree (the refund webhook may be
 * missed, and the customer may have closed the page that would otherwise check). Cashfree orders
 * only ("job_..."); older test orders from the previous gateway cannot be refunded here.
 */
export async function reconcileRefunds(limit = 20): Promise<number> {
  const supabase = getSupabase();
  const since = new Date(Date.now() - 3 * 24 * 60 * 60_000).toISOString();
  const { data, error } = await supabase
    .from("payments")
    .select("print_job_id, razorpay_order_id, refund_id, refund_status, print_jobs!inner(price_paise)")
    .eq("status", "captured")
    .eq("print_jobs.status", "print_failed")
    .like("razorpay_order_id", "job_%")
    .gte("print_jobs.updated_at", since)
    .or("refund_status.is.null,refund_status.in.(failed,pending)")
    .limit(limit);
  if (error) {
    console.error("[refund] Could not look for unfinished refunds", error);
    return 0;
  }

  let handled = 0;
  for (const row of (data ?? []) as unknown as StuckRefund[]) {
    const orderId = row.razorpay_order_id;
    if (!orderId) continue;
    const price = Array.isArray(row.print_jobs) ? row.print_jobs[0]?.price_paise : row.print_jobs?.price_paise;
    if (typeof price !== "number") continue;
    handled++;
    if (!row.refund_id || row.refund_status === "failed" || row.refund_status === null) {
      await refundFailedJob({ id: row.print_job_id, razorpay_order_id: orderId, price_paise: price });
      continue;
    }
    try {
      const refund = await fetchRefund(orderId, row.refund_id);
      if (!refund || refund.status === row.refund_status) continue;
      await supabase
        .from("payments")
        .update({ refund_status: refund.status, ...(refund.status === "processed" ? { status: "refunded" } : {}) })
        .eq("print_job_id", row.print_job_id);
      if (refund.status === "processed") {
        await supabase.from("print_jobs").update({ status: "refunded" }).eq("id", row.print_job_id).eq("status", "print_failed");
      }
    } catch (err) {
      console.error("[refund] Could not refresh refund status", { jobId: row.print_job_id, err });
    }
  }
  return handled;
}
