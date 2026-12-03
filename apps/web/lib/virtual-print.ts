// Virtual print mode: for shops with virtual_mode = true, the web backend
// itself advances jobs through the full print pipeline using Next.js `after()`
// and a cron/cleanup catch-up ticker so progression is safe on serverless.
//
// Auto-print flow (no release-code entry required):
//   paid/dispatched -> (3s: prepping) -> printing -> (10s: printing) -> printed

import { getSupabase } from "@/lib/supabase";
import { broadcastToKiosk } from "@/lib/kiosk-broadcast";
import { deleteDocuments } from "@/lib/retention";

export const VIRTUAL_DOWNLOAD_MS = 3_000; // dispatched -> printing
export const VIRTUAL_PRINT_MS = 10_000; // printing -> printed

function sleep(ms: number) {
  return new Promise<void>((r) => setTimeout(r, ms));
}

async function loadJob(jobId: string) {
  const supabase = getSupabase();
  const { data } = await supabase
    .from("print_jobs")
    .select("id, status, shop_id, file_path, updated_at")
    .eq("id", jobId)
    .single();
  return data as
    | { id: string; status: string; shop_id: string; file_path: string | null; updated_at: string }
    | null;
}

async function transitionJobStatus(
  jobId: string,
  expectedStatuses: string[],
  nextStatus: string
): Promise<boolean> {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("print_jobs")
    .update({ status: nextStatus, updated_at: new Date().toISOString() })
    .eq("id", jobId)
    .in("status", expectedStatuses)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  return !!data;
}

async function completeVirtualJob(
  jobId: string,
  shopId: string,
  filePath: string | null
): Promise<void> {
  const fileName = filePath?.split("/").pop()?.replace(/^\d+_/, "");
  const movedToPrinted = await transitionJobStatus(jobId, ["printing"], "printed");
  if (!movedToPrinted) return;

  if (filePath) {
    await deleteDocuments([filePath]);
  }
  await broadcastToKiosk(shopId, {
    type: "print:completed",
    jobId,
    fileName,
    sentAt: new Date().toISOString(),
  });
}

async function startVirtualPrinting(
  jobId: string,
  shopId: string,
  filePath: string | null
): Promise<boolean> {
  const fileName = filePath?.split("/").pop()?.replace(/^\d+_/, "");
  const movedToPrinting = await transitionJobStatus(
    jobId,
    ["paid", "dispatched", "released"],
    "printing"
  );
  if (!movedToPrinting) return false;

  await broadcastToKiosk(shopId, {
    type: "print:started",
    jobId,
    fileName,
    sentAt: new Date().toISOString(),
  });
  return true;
}

/**
 * Advance a paid job through the virtual print pipeline.
 * Designed to run inside Next.js `after()` (waitUntil) and guarded by
 * `advancePendingVirtualJobs()` on cron/cleanup if a serverless invocation stops early.
 */
export async function advanceVirtualJob(jobId: string): Promise<void> {
  try {
    const initial = await loadJob(jobId);
    if (!initial) return;
    const shopId = initial.shop_id;

    // Demo shops use the same one-at-a-time ordering as a physical node.
    while (true) {
      if (await isTerminal(jobId)) return;
      const { data: ready } = await getSupabase()
        .from("print_jobs")
        .select("id, status")
        .eq("shop_id", shopId)
        .in("status", ["dispatched", "awaiting_release", "released", "printing"])
        .order("updated_at", { ascending: true })
        .limit(50);
      const active = ready?.find((job) => job.status === "printing") ?? ready?.[0];
      if (!active || active.id === jobId) break;
      await sleep(1000);
    }

    await sleep(VIRTUAL_DOWNLOAD_MS);
    if (await isTerminal(jobId)) return;
    await startVirtualPrinting(jobId, shopId, initial.file_path);

    await sleep(VIRTUAL_PRINT_MS);
    if (await isTerminal(jobId)) return;
    await completeVirtualJob(jobId, shopId, initial.file_path);
  } catch (err) {
    console.error("[virtual-print] advance failed", { jobId, err });
  }
}

/**
 * Serverless catch-up ticker for cron / scheduled cleanup: advances any virtual
 * shop jobs whose `after()` timer was cut short by a serverless timeout.
 */
export async function advancePendingVirtualJobs(nowMs = Date.now()): Promise<number> {
  const supabase = getSupabase();
  const { data: virtualShops, error: shopsErr } = await supabase
    .from("shops")
    .select("id")
    .eq("virtual_mode", true);
  if (shopsErr || !virtualShops?.length) return 0;

  const shopIds = virtualShops.map((s) => s.id as string);
  const { data: pendingJobs, error: jobsErr } = await supabase
    .from("print_jobs")
    .select("id, shop_id, status, file_path, updated_at, created_at")
    .in("shop_id", shopIds)
    .in("status", ["paid", "dispatched", "released", "printing"])
    .order("created_at", { ascending: true })
    .limit(50);
  if (jobsErr || !pendingJobs?.length) return 0;

  let advanced = 0;
  const printingShops = new Set(
    pendingJobs.filter((j) => j.status === "printing").map((j) => j.shop_id as string)
  );

  for (const job of pendingJobs) {
    const updatedMs = new Date(job.updated_at).getTime();
    const ageMs = Number.isFinite(updatedMs) ? nowMs - updatedMs : 0;

    if (job.status === "printing") {
      if (ageMs >= VIRTUAL_PRINT_MS) {
        await completeVirtualJob(job.id, job.shop_id, job.file_path);
        printingShops.delete(job.shop_id);
        advanced++;
      }
      continue;
    }

    if (!printingShops.has(job.shop_id) && ageMs >= VIRTUAL_DOWNLOAD_MS) {
      const started = await startVirtualPrinting(job.id, job.shop_id, job.file_path);
      if (started) {
        printingShops.add(job.shop_id);
        advanced++;
      }
    }
  }

  return advanced;
}

async function isTerminal(jobId: string): Promise<boolean> {
  const supabase = getSupabase();
  const { data } = await supabase
    .from("print_jobs")
    .select("status")
    .eq("id", jobId)
    .single();
  if (!data) return true;
  return [
    "printed",
    "payment_failed",
    "print_failed",
    "refunded",
    "expired",
    "cancelled",
  ].includes(data.status);
}

export async function isVirtualShop(shopId: string): Promise<boolean> {
  const supabase = getSupabase();
  const { data } = await supabase
    .from("shops")
    .select("virtual_mode")
    .eq("id", shopId)
    .single();
  return !!data?.virtual_mode;
}
