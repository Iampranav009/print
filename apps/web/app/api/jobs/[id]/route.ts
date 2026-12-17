import { getSupabase } from "@/lib/supabase";
import { authorizeJobAccess } from "@/lib/jobs";
import { NextRequest } from "next/server";
import { fetchRefund, refundIdForOrder } from "@/lib/cashfree";
import { scheduleCleanup } from "@/lib/retention";
import { PRINTER_HEALTH_COLUMNS, printerProblem } from "@/lib/printer-online";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const access = await authorizeJobAccess(id);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }

  const supabase = getSupabase();
  scheduleCleanup();

  const {
    shop_owner_id: _shopOwnerId,
    shop_virtual_mode: _virtualMode,
    shop_status: _shopStatus,
    shop_online_payments_enabled: _onlineEnabled,
    user_id: _userId,
    ...job
  } = access.job;
  void _shopOwnerId;
  void _virtualMode;
  void _shopStatus;
  void _onlineEnabled;
  void _userId;

  const [{ data: ahead }, { data: payment }, { data: printer }] = await Promise.all([
    supabase.from("print_jobs")
      .select("id, status, created_at, updated_at")
      .eq("shop_id", job.shop_id)
      .in("status", ["dispatched", "awaiting_release", "released", "printing"])
      .order("updated_at", { ascending: true })
      .limit(100),
    supabase.from("payments")
      .select("refund_id, refund_status, razorpay_payment_id")
      .eq("print_job_id", id)
      .maybeSingle(),
    supabase.from("printers")
      .select(PRINTER_HEALTH_COLUMNS)
      .eq("shop_id", job.shop_id)
      .order("id", { ascending: true })
      .limit(1)
      .maybeSingle(),
  ]);
  // Lets the tracker say "waiting for the printer" instead of promising the print is starting.
  const printerConnected = printerProblem(printer, !!_virtualMode) !== "disconnected";
  const ordered = [...(ahead ?? [])].sort((a, b) =>
    Number(b.status === "printing") - Number(a.status === "printing") ||
    new Date(a.updated_at).getTime() - new Date(b.updated_at).getTime()
  );
  const place = ordered.findIndex((item) => item.id === id);
  let refundStatus = payment?.refund_status ?? null;
  let refundId = payment?.refund_id ?? null;
  const paymentId = payment?.razorpay_payment_id;
  const orderId = job.razorpay_order_id;
  if (job.status === "print_failed" && !refundId && paymentId && orderId) {
    // A refund request may have reached Cashfree even if our response or DB
    // write failed. Our refund_id is the job id, so look it up directly.
    try {
      const matching = (await fetchRefund(orderId, refundIdForOrder(orderId))) ?? (await fetchRefund(orderId, id));
      if (matching) {
        refundId = matching.id;
        refundStatus = matching.status;
        await supabase.from("payments").update({ refund_id: refundId, refund_status: refundStatus }).eq("print_job_id", id);
        if (matching.status === "processed") {
          await supabase.from("payments").update({ status: "refunded" }).eq("print_job_id", id);
          await supabase.from("print_jobs").update({ status: "refunded" }).eq("id", id).eq("status", "print_failed");
          job.status = "refunded";
        }
      }
    } catch (error) {
      console.error("[jobs] Refund reconciliation failed", { jobId: id, error });
    }
  }
  if (refundId && orderId && refundStatus !== "processed" && refundStatus !== "failed") {
    try {
      const refund = await fetchRefund(orderId, refundId);
      if (!refund) throw new Error(`Refund ${refundId} not found`);
      const previousRefundStatus = refundStatus;
      refundStatus = refund.status;
      if (refund.status !== previousRefundStatus) {
        await supabase.from("payments").update({ refund_status: refund.status }).eq("print_job_id", id);
      }
      if (refund.status === "processed" && job.status === "print_failed") {
        await supabase.from("payments").update({ status: "refunded" }).eq("print_job_id", id);
        await supabase.from("print_jobs").update({ status: "refunded" }).eq("id", id).eq("status", "print_failed");
        job.status = "refunded";
      }
    } catch (error) {
      console.error("[jobs] Refund status check failed", { jobId: id, error });
    }
  }
  return Response.json({
    job: { ...job, queueAhead: place >= 0 ? place : 0, estimatedWaitMinutes: place > 0 ? Math.max(1, Math.ceil(place * 1.5)) : 0,
      refundStatus, refundId, printerConnected },
  }, { headers: { "Cache-Control": "no-store" } });
}
