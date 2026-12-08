import { getSupabase } from "@/lib/supabase";
import { resolveAgentToken } from "@/lib/agent-auth";
import { isValidUuid } from "@/lib/upload-security";
import { refundFailedJob } from "@/lib/refunds";
import { deleteDocuments, scheduleCleanup } from "@/lib/retention";
import { broadcastToKiosk } from "@/lib/kiosk-broadcast";
import { NextRequest, after } from "next/server";
import type { JobStatus } from "@printbuddy/shared";

const VALID_AGENT_STATUSES = new Set<JobStatus>([
  "awaiting_release",
  "released",
  "printing",
  "printed",
  "print_failed",
]);

const TERMINAL_STATUSES = new Set<string>([
  "printed",
  "print_failed",
  "refunded",
  "expired",
  "cancelled",
]);

const VALID_TRANSITIONS: Partial<Record<JobStatus, JobStatus[]>> = {
  dispatched: ["awaiting_release", "printing", "print_failed"],
  awaiting_release: ["released", "printing", "print_failed"],
  released: ["printing", "print_failed"],
  printing: ["printed", "print_failed"],
};

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const agent = await resolveAgentToken(req.headers.get("authorization"));
  if (!agent) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!isValidUuid(id)) {
    return Response.json({ error: "Invalid job ID" }, { status: 400 });
  }

  let body: { status?: unknown; reason?: unknown; spoolerJobId?: unknown };
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object") {
      return Response.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    body = parsed as typeof body;
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (typeof body.status !== "string" || !VALID_AGENT_STATUSES.has(body.status as JobStatus)) {
    return Response.json({ error: "Invalid job status" }, { status: 400 });
  }
  const newStatus = body.status as JobStatus;
  const failureReason =
    typeof body.reason === "string" && body.reason.trim().length > 0
      ? body.reason.trim().slice(0, 500)
      : undefined;
  const spoolerJobId =
    typeof body.spoolerJobId === "string" && body.spoolerJobId.trim().length > 0
      ? body.spoolerJobId.trim().slice(0, 128)
      : undefined;

  const supabase = getSupabase();

  const { data: job } = await supabase
    .from("print_jobs")
    .select("id, status, shop_id, razorpay_order_id, price_paise, file_path, updated_at")
    .eq("id", id)
    .maybeSingle();

  if (!job || job.shop_id !== agent.shopId) {
    return Response.json({ error: "Job not found" }, { status: 404 });
  }

  if (job.status === newStatus) {
    return Response.json({
      ok: true,
      alreadyRecorded: true,
      id: job.id,
      status: job.status,
      updatedAt: job.updated_at,
    });
  }

  // Late terminal reports ("printed" / "print_failed") for a job that has already
  // reached a terminal state (e.g., "refunded", "expired", "printed", "print_failed")
  // return 200 idempotently with the current server state so the agent's SQLite queue
  // marks the ack complete without blocking or double-refunding.
  if (
    (newStatus === "printed" || newStatus === "print_failed") &&
    TERMINAL_STATUSES.has(job.status)
  ) {
    return Response.json({
      ok: true,
      alreadyRecorded: true,
      id: job.id,
      status: job.status,
      updatedAt: job.updated_at,
    });
  }

  const allowed = VALID_TRANSITIONS[job.status as JobStatus];
  if (!allowed?.includes(newStatus)) {
    return Response.json(
      { error: `Invalid transition: ${job.status} -> ${newStatus}` },
      { status: 400 }
    );
  }

  const nowIso = new Date().toISOString();
  const updateData: Record<string, unknown> = {
    status: newStatus,
    updated_at: nowIso,
  };
  if (failureReason) updateData.failure_reason = failureReason;
  if (spoolerJobId) updateData.spooler_job_id = spoolerJobId;

  let { data: changed, error: changeError } = await supabase
    .from("print_jobs")
    .update(updateData)
    .eq("id", id)
    .eq("status", job.status)
    .select("id")
    .maybeSingle();

  if (["42703", "PGRST204"].includes(changeError?.code ?? "") && spoolerJobId) {
    const { spooler_job_id: _ignored, ...legacyUpdate } = updateData;
    void _ignored;
    const fallback = await supabase
      .from("print_jobs")
      .update(legacyUpdate)
      .eq("id", id)
      .eq("status", job.status)
      .select("id")
      .maybeSingle();
    changed = fallback.data;
    changeError = fallback.error;
  }

  if (changeError) return Response.json({ error: "Status update failed" }, { status: 503 });
  if (!changed) return Response.json({ error: "Job status changed; retry safely" }, { status: 409 });

  const fileName = job.file_path?.split("/").pop()?.replace(/^\d+_/, "");
  if (newStatus === "printing") {
    await broadcastToKiosk(job.shop_id, { type: "print:started", jobId: id, fileName, sentAt: nowIso });
  } else if (newStatus === "printed") {
    await broadcastToKiosk(job.shop_id, { type: "print:completed", jobId: id, fileName, sentAt: nowIso });
  } else if (newStatus === "print_failed") {
    // Refund and kiosk notice run together so the refund never waits on the broadcast.
    await Promise.all([
      refundFailedJob(job),
      broadcastToKiosk(job.shop_id, { type: "print:failed", jobId: id, reason: failureReason, sentAt: nowIso }),
    ]);
  }

  if (newStatus === "printed" && job.file_path) {
    after(() => deleteDocuments([job.file_path]));
  }
  scheduleCleanup();

  return Response.json({ ok: true, id, status: newStatus, updatedAt: nowIso });
}
