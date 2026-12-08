import { getSupabase } from "@/lib/supabase";
import { resolveAgentToken } from "@/lib/agent-auth";
import { NextRequest } from "next/server";
import { printerForJob } from "@/lib/printer-routing";
import { RETENTION, minutesAgo, scheduleCleanup } from "@/lib/retention";
import { refundFailedJob } from "@/lib/refunds";

const MAX_WAIT_SECONDS = 5;
const WAKE_CHECK_MS = 1000;

export async function GET(req: NextRequest) {
  const agent = await resolveAgentToken(req.headers.get("authorization"));
  if (!agent) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getSupabase();
  scheduleCleanup();
  // Jobs older than this are failed and refunded by the cleanup, never printed late
  // when a printer reconnects (and a long-stuck "printing" job no longer blocks the queue).
  const freshSince = minutesAgo(RETENTION.waitingToPrint);

  // Opt-in long poll (?wait=N): hold the request until a job can be handed out, so a paid job
  // reaches the printer within ~1s instead of up to a full poll interval. Agents that don't
  // send the param get the immediate answer as before.
  const wait = Math.min(Math.max(Number(req.nextUrl.searchParams.get("wait")) || 0, 0), MAX_WAIT_SECONDS);
  if (wait > 0) {
    const deadline = Date.now() + wait * 1000;
    while (Date.now() < deadline) {
      const [{ data: ready }, { data: busy }] = await Promise.all([
        supabase.from("print_jobs").select("id").eq("shop_id", agent.shopId)
          .in("status", ["dispatched", "released", "awaiting_release"]).gte("updated_at", freshSince)
          .limit(1).maybeSingle(),
        supabase.from("print_jobs").select("id").eq("shop_id", agent.shopId)
          .eq("status", "printing").gte("updated_at", freshSince).limit(1).maybeSingle(),
      ]);
      if (ready && !busy) break;
      if (req.signal.aborted) return Response.json({ job: null, announcements: [] });
      await new Promise((r) => setTimeout(r, Math.min(WAKE_CHECK_MS, Math.max(deadline - Date.now(), 0))));
    }
  }

  // A physical printer has one active slot. Other paid jobs remain durable
  // in the database and become eligible when this job finishes.
  const { data: printing, error: printingError } = await supabase
    .from("print_jobs")
    .select("id")
    .eq("shop_id", agent.shopId)
    .eq("status", "printing")
    .gte("updated_at", freshSince)
    .limit(1)
    .maybeSingle();
  if (printingError) return Response.json({ error: "Queue unavailable" }, { status: 503 });

  const [{ data: job }, { data: announcements }, { data: printer, error: printerError }] = await Promise.all([
    supabase
      .from("print_jobs")
      .select(
        "id, file_path, file_mime, pages, copies, color, orientation, paper, duplex, duplex_edge, page_range, number_up, collate, quality, media_type, reverse, scaling, finishings, sides_billed, status, debug_fail_reason, price_paise"
      )
      .eq("shop_id", agent.shopId)
      .in("status", ["dispatched", "released", "awaiting_release"])
      .gte("updated_at", freshSince)
      // Preserve FIFO even when the vendor asks the agent to retry a job.
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle(),

    // Pending payment-failed announcements for this shop (last 2 hours, unacked).
    supabase
      .from("print_jobs")
      .select("id, price_paise")
      .eq("shop_id", agent.shopId)
      .eq("status", "payment_failed")
      .is("sound_ack_at", null)
      .gte("created_at", new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString())
      .limit(20),
    supabase.from("printers").select("os_printer_name, bw_os_printer_name, color_os_printer_name")
      .eq("shop_id", agent.shopId).order("id").limit(1).maybeSingle(),
  ]);
  if (printerError) return Response.json({ error: "Printer routing unavailable" }, { status: 503 });

  if (printing || !job) {
    return Response.json({
      job: null,
      announcements: (announcements ?? []).map((a) => ({
        id: a.id,
        kind: "payment_failed" as const,
        amount_paise: a.price_paise ?? 0,
      })),
    });
  }

  if (!job.file_path) {
    // A job without a document can never print; fail it (and refund) instead of returning a 500 that blocks the queue.
    const { data: failed } = await supabase
      .from("print_jobs")
      .update({ status: "print_failed", failure_reason: "Document missing.", updated_at: new Date().toISOString() })
      .eq("id", job.id)
      .eq("status", job.status)
      .select("id, razorpay_order_id, price_paise")
      .maybeSingle();
    if (failed) await refundFailedJob(failed);
    return Response.json({ job: null, announcements: [] });
  }
  const isLayout = job.file_path.endsWith(".layout.pdf");

  const { data: signedUrl } = await supabase.storage
    .from("documents")
    .createSignedUrl(job.file_path, 300);

  return Response.json({
    job: {
      id: job.id,
      osPrinterName: printerForJob(printer, job.color),
      status: job.status,
      downloadUrl: signedUrl?.signedUrl || null,
      fileMime: job.file_mime,
      pages: job.pages,
      copies: job.copies,
      color: job.color,
      // The layout PDF is already rotated for landscape; sending the orientation again would rotate it twice.
      orientation: isLayout ? "portrait" : job.orientation,
      paper: job.paper,
      duplex: job.duplex,
      duplexEdge: job.duplex_edge,
      pageRange: isLayout ? null : job.page_range,
      numberUp: isLayout ? 1 : job.number_up,
      collate: job.collate,
      quality: job.quality,
      mediaType: job.media_type,
      reverse: isLayout ? false : job.reverse,
      scaling: isLayout ? "none" : job.scaling,
      finishings: job.finishings,
      sidesBilled: job.sides_billed,
      pricePaise: job.price_paise ?? 0,
      ...(job.debug_fail_reason ? { simulateFail: job.debug_fail_reason } : {}),
    },
    announcements: (announcements ?? []).map((a) => ({
      id: a.id,
      kind: "payment_failed" as const,
      amount_paise: a.price_paise ?? 0,
    })),
  });
}
