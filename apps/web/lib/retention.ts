import { after } from "next/server";
import { getSupabase } from "@/lib/supabase";
import { reconcileRefunds, refundFailedJob } from "@/lib/refunds";
import { broadcastToKiosk } from "@/lib/kiosk-broadcast";
import { advancePendingVirtualJobs } from "@/lib/virtual-print";
import { primaryPrinters, printerProblem } from "@/lib/printer-online";
import { PRINTER_DISCONNECTED_REASON } from "@/lib/kiosk-events";

/** How long things live, in minutes. The privacy and refund pages describe these numbers. */
export const RETENTION = {
  /** A document is kept this long after its job finishes (printed, failed, refunded, expired). */
  finishedFile: 5,
  /** An unpaid order, or an upload never turned into an order, expires after this. */
  unpaid: 20,
  /** A cash order waits for the customer to pay at the counter, so it lives longer than an online order. */
  cashUnpaid: 60,
  /** A paid order that hasn't printed by now is failed and refunded instead of printing late. */
  waitingToPrint: 30,
  /** A paid order waiting while the shop's printer is disconnected is failed and refunded after this. */
  printerDisconnected: 2,
};

export const WAITING_TO_PRINT = ["paid", "dispatched", "awaiting_release", "released", "printing"];
const UNPAID = ["priced", "awaiting_payment", "payment_failed"];

export function minutesAgo(minutes: number) {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

export async function deleteDocuments(paths: string[]) {
  const storage = getSupabase().storage.from("documents");
  for (let i = 0; i < paths.length; i += 100) {
    const batch = paths.slice(i, i + 100);
    const { error } = await storage.remove(batch);
    if (error) console.error("[retention] Could not delete documents", { count: batch.length, error });
  }
}

/** Closes unpaid orders and fails (and refunds) paid orders that never printed. */
export async function expireStaleJobs() {
  const supabase = getSupabase();

  // Online orders expire after `unpaid`; cash orders (paid at the counter) after `cashUnpaid`.
  const [{ data: expiredOnline, error: expireError }, { data: expiredCash, error: cashExpireError }] = await Promise.all([
    supabase
      .from("print_jobs")
      .update({ status: "expired" })
      .in("status", UNPAID)
      .or("payment_method.is.null,payment_method.neq.cash")
      .lt("updated_at", minutesAgo(RETENTION.unpaid))
      .select("id"),
    supabase
      .from("print_jobs")
      .update({ status: "expired" })
      .in("status", UNPAID)
      .eq("payment_method", "cash")
      .lt("updated_at", minutesAgo(RETENTION.cashUnpaid))
      .select("id"),
  ]);
  if (expireError || cashExpireError) console.error("[retention] Could not expire unpaid jobs", expireError ?? cashExpireError);
  const expired = [...(expiredOnline ?? []), ...(expiredCash ?? [])];
  if (expired?.length) {
    await supabase
      .from("payments")
      .update({ status: "failed" })
      .in("print_job_id", expired.map((job) => job.id))
      .eq("status", "pending");
  }

  const failedForPrinter = await failJobsAtDisconnectedPrinters();

  const { data: stale, error: staleError } = await supabase
    .from("print_jobs")
    .select("id, status, shop_id")
    .in("status", WAITING_TO_PRINT)
    .lt("updated_at", minutesAgo(RETENTION.waitingToPrint))
    .limit(50);
  if (staleError) console.error("[retention] Could not read stale jobs", staleError);

  let failedCount = failedForPrinter;
  for (const job of stale ?? []) {
    if (await failAndRefund(job, `Not printed within ${RETENTION.waitingToPrint} minutes of payment.`)) failedCount++;
  }

  return { expired: expired?.length ?? 0, failed: failedCount };
}

async function failAndRefund(job: { id: string; status: string; shop_id: string }, reason: string) {
  // Conditional on the old status so a printer picking it up at the same moment wins cleanly.
  const { data: failed } = await getSupabase()
    .from("print_jobs")
    .update({ status: "print_failed", failure_reason: reason })
    .eq("id", job.id)
    .eq("status", job.status)
    .select("id, razorpay_order_id, price_paise")
    .maybeSingle();
  if (!failed) return false;
  await refundFailedJob(failed);
  await broadcastToKiosk(job.shop_id, { type: "print:failed", jobId: job.id, reason, sentAt: new Date().toISOString() });
  return true;
}

/**
 * Paid jobs that haven't started printing, at a shop whose printer has been
 * disconnected, are failed and refunded instead of waiting out the full window.
 * Jobs already "printing" are left alone: paper may already be on its way.
 */
export async function failJobsAtDisconnectedPrinters() {
  const supabase = getSupabase();
  const { data: waiting, error } = await supabase
    .from("print_jobs")
    .select("id, status, shop_id")
    .in("status", WAITING_TO_PRINT.filter((s) => s !== "printing"))
    .lt("updated_at", minutesAgo(RETENTION.printerDisconnected))
    .limit(50);
  if (error) {
    console.error("[retention] Could not read waiting jobs", error);
    return 0;
  }
  if (!waiting?.length) return 0;
  const shopIds = [...new Set(waiting.map((j) => j.shop_id))];
  const [printers, { data: shops }] = await Promise.all([
    primaryPrinters(supabase, shopIds),
    supabase.from("shops").select("id, virtual_mode").in("id", shopIds),
  ]);
  const virtual = new Map((shops ?? []).map((s) => [s.id, !!s.virtual_mode]));
  let count = 0;
  for (const job of waiting) {
    const isVirtual = virtual.get(job.shop_id);
    // Unknown shop (lookup failed): don't refund on a guess; the 30-minute rule still applies.
    if (isVirtual === undefined) continue;
    if (printerProblem(printers.get(job.shop_id), isVirtual) !== "disconnected") continue;
    if (await failAndRefund(job, PRINTER_DISCONNECTED_REASON)) count++;
  }
  return count;
}

/** Deletes documents of finished jobs and abandoned uploads. */
export async function purgeExpiredFiles() {
  const { data, error } = await getSupabase().rpc("expired_document_paths", {
    finished_minutes: RETENTION.finishedFile,
    orphan_minutes: RETENTION.unpaid,
    max_rows: 500,
  });
  if (error) {
    console.error("[retention] Could not list expired documents", error);
    return 0;
  }
  const paths = ((data ?? []) as { path: string }[]).map((row) => row.path);
  if (paths.length) await deleteDocuments(paths);
  return paths.length;
}

export async function runCleanup() {
  const virtualAdvanced = await advancePendingVirtualJobs();
  const jobs = await expireStaleJobs();
  const refundsRetried = await reconcileRefunds();
  const deletedFiles = await purgeExpiredFiles();
  return { ...jobs, deletedFiles, virtualAdvanced, refundsRetried };
}

let lastRun = 0;

/** Runs cleanup after the current response, at most once a minute per server instance. */
export function scheduleCleanup() {
  // Only run automatic background cleanup/refunds in real production deployments
  // (never in local dev, sandbox, or Vercel preview deployments).
  const isProdDeployment =
    process.env.NODE_ENV === "production" &&
    (process.env.VERCEL_ENV ? process.env.VERCEL_ENV === "production" : true) &&
    process.env.CASHFREE_ENV === "production";
  if (!isProdDeployment) return;
  if (Date.now() - lastRun < 60_000) return;
  lastRun = Date.now();
  after(() => runCleanup().then(
    () => undefined,
    (error) => console.error("[retention] Cleanup failed", error),
  ));
}
