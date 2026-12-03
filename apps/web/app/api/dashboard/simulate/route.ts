import { getSupabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/admin";
import { isValidUuid, safeParseJson } from "@/lib/upload-security";
import { computePrice } from "@/lib/pricing";
import type { PrintOptions, Pricing } from "@printbuddy/shared";
import { NextRequest } from "next/server";
import crypto from "crypto";

function isTestMode(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.CASHFREE_ENV === "sandbox";
}

function makeMinimalPdf(): Uint8Array {
  const pdf = `%PDF-1.0
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/MediaBox[0 0 612 792]/Parent 2 0 R/Resources<<>>>>endobj
xref
0 4
0000000000 65535 f
0000000009 00000 n
0000000058 00000 n
0000000115 00000 n
trailer<</Size 4/Root 1 0 R>>
startxref
206
%%EOF`;
  return new TextEncoder().encode(pdf);
}

export async function POST(req: NextRequest) {
  const gate = await requireAdmin();
  if (gate.error) {
    return Response.json({ error: gate.error }, { status: gate.status });
  }

  if (!isTestMode()) {
    return Response.json(
      { error: "Simulate endpoints are only available in non-production Cashfree sandbox mode" },
      { status: 403 }
    );
  }

  const parsed = await safeParseJson(req);
  if (!parsed.ok) return parsed.response;
  const { action, shopId, jobId, status, reason } = parsed.data as {
    action: string;
    shopId?: string;
    jobId?: string;
    status?: string;
    reason?: string;
  };
  if (shopId !== undefined && !isValidUuid(shopId)) {
    return Response.json({ error: "Invalid shopId" }, { status: 400 });
  }
  if (jobId !== undefined && !isValidUuid(jobId)) {
    return Response.json({ error: "Invalid jobId" }, { status: 400 });
  }

  const supabase = getSupabase();

  if (action === "create_test_job") {
    const sid = shopId || "00000000-0000-0000-0000-000000000001";

    const filePath = `${sid}/${crypto.randomUUID()}.pdf`;
    const pdfBuf = makeMinimalPdf();

    const { error: upErr } = await supabase.storage
      .from("documents")
      .upload(filePath, pdfBuf, { contentType: "application/pdf", upsert: true });

    if (upErr) {
      console.error("[dashboard/simulate] upload failed:", upErr);
      return Response.json({ error: "Upload failed" }, { status: 500 });
    }

    const { data: pricing, error: pricingErr } = await supabase
      .from("pricing")
      .select(
        "bw_page_paise, color_page_paise, a3_multiplier, duplex_factor, min_charge_paise, media_type_surcharges"
      )
      .eq("shop_id", sid)
      .single();

    if (pricingErr || !pricing) {
      return Response.json({ error: "Pricing not found" }, { status: 404 });
    }

    const options: PrintOptions = {
      copies: 1,
      color: false,
      orientation: "portrait",
      paper: "A4",
      duplex: false,
      duplex_edge: "long",
      pageRange: null,
      numberUp: 1,
      collate: true,
      quality: "normal",
      mediaType: "plain",
      reverse: false,
      scaling: "none",
      finishings: [],
    };

    const breakdown = computePrice(pricing as Pricing, options, 1);

    const insertRow = {
      shop_id: sid,
      file_path: filePath,
      file_mime: "application/pdf",
      pages: 1,
      copies: 1,
      color: false,
      orientation: "portrait",
      paper: "A4",
      duplex: false,
      duplex_edge: "long",
      page_range: null,
      number_up: 1,
      collate: true,
      quality: "normal",
      media_type: "plain",
      reverse: false,
      scaling: "none",
      finishings: [] as string[],
      sides_billed: breakdown.sides,
      price_paise: breakdown.price_paise,
      status: "priced",
      is_virtual: true,
    };

    let { data: job, error: jobErr } = await supabase
      .from("print_jobs")
      .insert(insertRow)
      .select("id")
      .single();
    if (["42703", "PGRST204"].includes(jobErr?.code ?? "")) {
      const { is_virtual: _ignored, ...legacyRow } = insertRow;
      void _ignored;
      const fallback = await supabase
        .from("print_jobs")
        .insert(legacyRow)
        .select("id")
        .single();
      job = fallback.data;
      jobErr = fallback.error;
    }

    if (jobErr || !job) {
      return Response.json({ error: "Failed to create job" }, { status: 500 });
    }

    return Response.json({
      jobId: job.id,
      pricePaise: breakdown.price_paise,
    });
  }

  if (action === "simulate_dispatch") {
    if (!jobId) {
      return Response.json({ error: "jobId required" }, { status: 400 });
    }

    await supabase
      .from("print_jobs")
      .update({ status: "dispatched", updated_at: new Date().toISOString() })
      .eq("id", jobId);

    return Response.json({ ok: true });
  }

  if (action === "advance_status") {
    if (!jobId || !status) {
      return Response.json({ error: "jobId and status required" }, { status: 400 });
    }

    const updateData: Record<string, unknown> = {
      status,
      updated_at: new Date().toISOString(),
    };
    if (reason) updateData.failure_reason = reason;

    await supabase.from("print_jobs").update(updateData).eq("id", jobId);

    return Response.json({ ok: true });
  }

  if (action === "set_debug_fail") {
    if (!jobId) {
      return Response.json({ error: "jobId required" }, { status: 400 });
    }
    await supabase
      .from("print_jobs")
      .update({ debug_fail_reason: reason || null, updated_at: new Date().toISOString() })
      .eq("id", jobId);
    return Response.json({ ok: true });
  }

  return Response.json({ error: `Unknown action: ${action}` }, { status: 400 });
}
