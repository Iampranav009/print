import { getSupabase } from "@/lib/supabase";
import { printerProblem, PRINTER_OFFLINE_MESSAGE } from "@/lib/printer-online";
import { createClient as createServerSupabase } from "@/lib/supabase/server";
import { createOrder, isCashfreeProduction } from "@/lib/cashfree";
import { splitVendorForShop } from "@/lib/vendor-settlement";
import { computePrice, MAX_TOTAL_PAGES } from "@/lib/pricing";
import { DEFAULT_CAPABILITIES, type PrintOptions, type Pricing, type PrinterCapabilities } from "@printbuddy/shared";
import { convertImageToPdf, preparePrintPdf } from "@/lib/print-layout";
import {
  detectMimeFromMagicBytes,
  isValidUploadPath,
  isValidUuid,
  readCheckedBlobBytes,
} from "@/lib/upload-security";
import { PDFDocument } from "pdf-lib";
import { after, NextRequest } from "next/server";
import { scheduleCleanup } from "@/lib/retention";
import { checkShopAcceptingJobs } from "@/lib/subscription";

const VIRTUAL_SHOP_ID = "00000000-0000-0000-0000-000000000001";

// Client sends { range, number_up } — normalise to the canonical names.
function normalizeOptions(raw: Record<string, unknown>): Partial<PrintOptions> {
  return {
    copies: raw.copies as number | undefined,
    color: raw.color as boolean | undefined,
    orientation: raw.orientation as PrintOptions["orientation"] | undefined,
    paper: raw.paper as string | undefined,
    duplex: raw.duplex as boolean | undefined,
    duplex_edge: raw.duplex_edge as PrintOptions["duplex_edge"] | undefined,
    pageRange: (raw.pageRange as string | null | undefined) ?? (raw.range as string | null | undefined) ?? null,
    numberUp: (raw.numberUp as number | undefined) ?? (raw.number_up as number | undefined),
    collate: raw.collate as boolean | undefined,
    quality: raw.quality as PrintOptions["quality"] | undefined,
    mediaType: (raw.mediaType as string | undefined) ?? (raw.media_type as string | undefined),
    reverse: raw.reverse as boolean | undefined,
    scaling: raw.scaling as PrintOptions["scaling"] | undefined,
    finishings: raw.finishings as string[] | undefined,
  };
}

function deriveSides(duplex: boolean, duplex_edge: "long" | "short"): string {
  if (!duplex) return "one-sided";
  return duplex_edge === "short" ? "two-sided-short-edge" : "two-sided-long-edge";
}

function validateAgainstCapabilities(
  options: PrintOptions,
  caps: PrinterCapabilities
): string | null {
  if (options.color && !caps.color) {
    return "This printer does not support color printing.";
  }
  if (!caps.media.includes(options.paper)) {
    return `Paper size "${options.paper}" is not supported. Available: ${caps.media.join(", ")}`;
  }
  const sidesValue = deriveSides(options.duplex, options.duplex_edge);
  if (!caps.sides.includes(sidesValue)) {
    return `Sides mode "${sidesValue}" is not supported. Available: ${caps.sides.join(", ")}`;
  }
  if (!caps.number_up.includes(options.numberUp || 1)) {
    return `${options.numberUp}-up is not supported. Available: ${caps.number_up.join(", ")}`;
  }
  if (!caps.quality.includes(options.quality || "normal")) {
    return `Quality "${options.quality}" is not supported. Available: ${caps.quality.join(", ")}`;
  }
  if (
    options.mediaType &&
    options.mediaType !== "plain" &&
    !caps.media_types.includes(options.mediaType)
  ) {
    return `Media type "${options.mediaType}" is not supported. Available: ${caps.media_types.join(", ")}`;
  }
  if (options.reverse && !caps.reverse) {
    return "Reverse order printing is not supported by this printer.";
  }
  if (
    options.scaling &&
    options.scaling !== "none" &&
    !caps.scaling.includes(options.scaling)
  ) {
    return `Scaling "${options.scaling}" is not supported. Available: ${caps.scaling.join(", ")}`;
  }
  if (options.copies > (caps.max_copies || 99)) {
    return `Maximum copies is ${caps.max_copies}. You requested ${options.copies}.`;
  }
  for (const f of options.finishings || []) {
    if (!caps.finishings.includes(f)) {
      return `Finishing "${f}" is not supported. Available: ${caps.finishings.join(", ")}`;
    }
  }
  return null;
}

export async function POST(req: NextRequest) {
  const authed = await createServerSupabase();
  const { data: { user } } = await authed.auth.getUser();
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const rawShopId = typeof body.shopId === "string" ? body.shopId.trim() : undefined;
  const filePath = typeof body.filePath === "string" ? body.filePath.trim() : undefined;
  const rawOptions = (body.options ?? null) as Record<string, unknown> | null;
  const paymentMethod = body.paymentMethod === "cash" ? "cash" : "online";
  const withOrder = paymentMethod === "online" && body.withOrder !== false; // default true — client wants a
                                              // Cashfree order in the same call

  if (!filePath || !rawOptions || typeof rawOptions !== "object") {
    return Response.json({ error: "Missing required fields" }, { status: 400 });
  }

  // "virtual" is a shorthand the client uses when the user isn't yet bound
  // to a real shop — route it to the pilot/demo shop.
  const shopId = !rawShopId || rawShopId === "virtual" ? VIRTUAL_SHOP_ID : rawShopId;
  if (!isValidUuid(shopId)) {
    return Response.json({ error: "Invalid shopId" }, { status: 400 });
  }
  if (!isValidUploadPath(filePath, shopId, user.id)) {
    return Response.json({ error: "Invalid filePath" }, { status: 400 });
  }

  const options = normalizeOptions(rawOptions);
  if (options.orientation !== undefined && !["portrait", "landscape"].includes(options.orientation as string)) {
    return Response.json({ error: "Invalid orientation" }, { status: 400 });
  }
  if (options.duplex_edge !== undefined && !["long", "short"].includes(options.duplex_edge as string)) {
    return Response.json({ error: "Invalid duplex_edge" }, { status: 400 });
  }
  if (options.finishings !== undefined &&
      (!Array.isArray(options.finishings) || options.finishings.length > 10 ||
       !options.finishings.every((f) => typeof f === "string" && f.length <= 40))) {
    return Response.json({ error: "Invalid finishings" }, { status: 400 });
  }

  const userId = user.id;
  const rawName = body.displayName ?? user.user_metadata?.full_name ?? user.user_metadata?.name;
  const displayName = typeof rawName === "string"
    ? rawName.trim().split(/\s+/)[0].slice(0, 32) || null
    : null;
  // Only the provider's own https photo URL; never a client-supplied value.
  const rawAvatar = user.user_metadata?.avatar_url ?? user.user_metadata?.picture;
  const avatarUrl = typeof rawAvatar === "string" && /^https:\/\/\S{1,500}$/.test(rawAvatar) ? rawAvatar : null;

  const supabase = getSupabase();
  scheduleCleanup();

  // Independent lookups run together (each is a cross-region round trip); the checks below
  // still run in the original order so the same error wins as before.
  const [shopRes, accepting, pricingRes, printerRes, downloadRes] = await Promise.all([
    supabase
      .from("shops")
      .select("id, status, virtual_mode, cash_payments_enabled, online_payments_enabled")
      .eq("id", shopId)
      .maybeSingle(),
    checkShopAcceptingJobs(supabase, shopId),
    supabase
      .from("pricing")
      .select(
        "bw_page_paise, color_page_paise, a3_multiplier, duplex_factor, min_charge_paise, media_type_surcharges"
      )
      .eq("shop_id", shopId)
      .single(),
    supabase
      .from("printers")
      .select("capabilities, color_enabled, duplex_enabled, mode, online, status, last_seen_at")
      .eq("shop_id", shopId)
      .order("id", { ascending: true })
      .limit(1)
      .maybeSingle(),
    supabase.storage.from("documents").download(filePath),
  ]);
  const { data: shop, error: shopErr } = shopRes;
  if (shopErr || !shop) {
    return Response.json({ error: "Shop not found" }, { status: 404 });
  }
  if (shop.status !== "active") {
    return Response.json({ error: "This shop is currently paused or inactive." }, { status: 403 });
  }
  if (!accepting.accepting) {
    return Response.json({ error: accepting.reason, code: accepting.code }, { status: 403 });
  }
  if (paymentMethod === "cash" && !shop.cash_payments_enabled) {
    return Response.json({ error: "This shop does not accept cash payments." }, { status: 400 });
  }
  if (paymentMethod === "online" && shop.online_payments_enabled === false) {
    return Response.json({ error: "This shop does not accept online payments." }, { status: 400 });
  }
  if (shop.virtual_mode && paymentMethod === "online" && isCashfreeProduction()) {
    return Response.json(
      { error: "Real-money online payments are disabled while test mode is active." },
      { status: 403 }
    );
  }

  // Never take money for a print the shop can't make right now.
  if (printerProblem(printerRes.data, !!shop.virtual_mode) !== null) {
    return Response.json({ error: PRINTER_OFFLINE_MESSAGE, code: "PRINTER_OFFLINE" }, { status: 503 });
  }

  const { data: pricing, error: pricingErr } = pricingRes;

  if (pricingErr || !pricing) {
    return Response.json({ error: "Shop pricing not found" }, { status: 404 });
  }

  const { data: printer } = printerRes;

  const safeOptionsForValidation: PrintOptions = {
    copies: options.copies || 1,
    color: options.color ?? false,
    orientation: options.orientation || "portrait",
    paper: options.paper || "A4",
    duplex: options.duplex ?? false,
    duplex_edge: options.duplex_edge || "long",
    pageRange: options.pageRange ?? null,
    numberUp: options.numberUp || 1,
    collate: options.collate ?? true,
    quality: options.quality || "normal",
    mediaType: options.mediaType || "plain",
    reverse: options.reverse ?? false,
    scaling: options.scaling || "none",
    finishings: options.finishings || [],
  };

  if (printer?.color_enabled === false && safeOptionsForValidation.color) {
    return Response.json({ error: "Color printing is disabled for this shop." }, { status: 422 });
  }
  if (printer?.duplex_enabled === false && safeOptionsForValidation.duplex) {
    return Response.json({ error: "Double-sided printing is disabled for this shop." }, { status: 422 });
  }

  const effectiveCapabilities = (printer?.capabilities as PrinterCapabilities | null) ?? DEFAULT_CAPABILITIES;
  const capError = validateAgainstCapabilities(
    safeOptionsForValidation,
    effectiveCapabilities
  );
  if (capError) {
    return Response.json({ error: capError }, { status: 422 });
  }

  const { data: fileData, error: fileErr } = downloadRes;

  if (fileErr || !fileData) {
    return Response.json({ error: "File not found in storage" }, { status: 404 });
  }

  const readRes = await readCheckedBlobBytes(fileData);
  if (!readRes.ok) {
    return Response.json({ error: readRes.error }, { status: readRes.status });
  }

  const mime = detectMimeFromMagicBytes(readRes.bytes);
  if (!mime) {
    return Response.json(
      { error: "Unsupported file format. Only PDF, JPG, and PNG are allowed." },
      { status: 415 }
    );
  }

  let pdfBytes: Uint8Array;
  if (mime === "application/pdf") {
    pdfBytes = readRes.bytes;
  } else {
    try {
      pdfBytes = await convertImageToPdf(readRes.bytes, mime);
    } catch (err) {
      return Response.json(
        { error: err instanceof Error ? err.message : "Could not process uploaded image" },
        { status: 422 }
      );
    }
  }

  let totalPages: number;
  try {
    const pdf = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
    totalPages = pdf.getPageCount();
  } catch {
    return Response.json({ error: "Could not read PDF" }, { status: 422 });
  }
  if (totalPages > MAX_TOTAL_PAGES) {
    return Response.json(
      { error: `This document has ${totalPages} pages. The maximum is ${MAX_TOTAL_PAGES} pages per print job.` },
      { status: 422 }
    );
  }

  const safeOptions = safeOptionsForValidation;

  let breakdown;
  try { breakdown = computePrice(pricing as Pricing, safeOptions, totalPages); }
  catch (error) { return Response.json({error: error instanceof Error ? error.message : "Invalid print options"}, {status:400}); }

  let printPath: string;
  try {
    const prepared = await preparePrintPdf(pdfBytes, safeOptions);
    printPath = `${shopId}/${userId}/${crypto.randomUUID()}.layout.pdf`;
    const {error: uploadError} = await supabase.storage.from("documents").upload(printPath, prepared, {contentType:"application/pdf"});
    if(uploadError) throw uploadError;
  } catch { return Response.json({error:"Could not prepare the selected print layout"}, {status:422}); }

  const jobPayload = {
      shop_id: shopId,
      user_id: userId,
      display_name: displayName,
      avatar_url: avatarUrl,
      file_path: printPath,
      file_mime: "application/pdf",
      pages: breakdown.selected_pages,
      copies: safeOptions.copies,
      color: safeOptions.color,
      orientation: safeOptions.orientation,
      paper: safeOptions.paper,
      duplex: safeOptions.duplex,
      duplex_edge: safeOptions.duplex_edge,
      page_range: safeOptions.pageRange,
      number_up: safeOptions.numberUp,
      collate: safeOptions.collate,
      quality: safeOptions.quality,
      media_type: safeOptions.mediaType,
      reverse: safeOptions.reverse,
      scaling: safeOptions.scaling,
      finishings: safeOptions.finishings,
      sides_billed: breakdown.sides,
      price_paise: breakdown.price_paise,
      status: paymentMethod === "cash" ? "awaiting_payment" : "priced",
      payment_method: paymentMethod,
      is_virtual: !!shop.virtual_mode,
    };
  let { data: job, error: jobErr } = await supabase
    .from("print_jobs").insert(jobPayload).select("id").single();
  const { avatar_url: _avatarNotMigrated, ...noAvatarPayload } = jobPayload;
  void _avatarNotMigrated;
  if (["42703", "PGRST204"].includes(jobErr?.code ?? "")) {
    // The avatar migration may lag behind this deploy; keep the name working.
    const retry = await supabase.from("print_jobs").insert(noAvatarPayload).select("id").single();
    job = retry.data;
    jobErr = retry.error;
  }
  if (["42703", "PGRST204"].includes(jobErr?.code ?? "")) {
    const { display_name: _notYetMigrated, is_virtual: _virtualNotMigrated, ...legacyPayload } = noAvatarPayload;
    void _notYetMigrated;
    void _virtualNotMigrated;
    const fallback = await supabase.from("print_jobs").insert(legacyPayload).select("id").single();
    job = fallback.data;
    jobErr = fallback.error;
  }

  if (jobErr || !job) {
    console.error("[jobs] insert failed", jobErr);
    if (printPath !== filePath) await supabase.storage.from("documents").remove([printPath]);
    return Response.json({ error: "Failed to create job" }, { status: 500 });
  }

  if (paymentMethod === "cash") {
    const { error: paymentError } = await supabase.from("payments").insert({
      print_job_id: job.id,
      amount_paise: breakdown.price_paise,
      status: "pending",
      payment_method: "cash",
    });
    if (paymentError) {
      await supabase.from("print_jobs").delete().eq("id", job.id);
      if (printPath !== filePath) await supabase.storage.from("documents").remove([printPath]);
      return Response.json({ error: "Could not start cash payment confirmation" }, { status: 500 });
    }
  }

  // Remove the original raw upload once the print_jobs row points to the .layout.pdf (after the response).
  if (printPath !== filePath) {
    after(async () => {
      const { error: removeOrigErr } = await supabase.storage.from("documents").remove([filePath]);
      if (removeOrigErr) {
        console.error("[jobs] failed to delete original raw upload", { filePath, removeOrigErr });
      }
    });
  }

  // Optionally mint the Cashfree order in the same call. The mobile client
  // does this to avoid a second round-trip before opening checkout.
  let orderResult: {
    orderId: string;
    paymentSessionId: string;
    cashfreeMode: "production" | "sandbox";
    amount: number;
    currency: string;
  } | null = null;

  if (withOrder) {
    try {
      const order = await createOrder(job.id, breakdown.price_paise, {
        phone: user?.phone ?? (user?.user_metadata?.contact_phone as string | undefined),
        email: user?.email,
        name: typeof user?.user_metadata?.full_name === "string"
          ? user.user_metadata.full_name
          : typeof user?.user_metadata?.name === "string"
            ? user.user_metadata.name
            : undefined,
      }, await splitVendorForShop(supabase, shopId));

      const [{ error: jobOrderUpdateErr }, { error: paymentUpsertErr }] = await Promise.all([
        supabase
          .from("print_jobs")
          .update({
            razorpay_order_id: order.orderId,
            status: "awaiting_payment",
            updated_at: new Date().toISOString(),
          })
          .eq("id", job.id),
        supabase.from("payments").upsert(
          {
            print_job_id: job.id,
            razorpay_order_id: order.orderId,
            amount_paise: breakdown.price_paise,
            status: "pending",
            payment_method: "online",
          },
          { onConflict: "print_job_id" }
        ),
      ]);

      if (jobOrderUpdateErr || paymentUpsertErr) {
        console.error("[jobs] order DB sync failed", { jobOrderUpdateErr, paymentUpsertErr });
      } else {
        orderResult = {
          orderId: order.orderId,
          paymentSessionId: order.paymentSessionId,
          cashfreeMode: isCashfreeProduction() ? "production" : "sandbox",
          amount: breakdown.price_paise,
          currency: "INR",
        };
      }
    } catch (err) {
      console.error("[jobs] order create failed", err);
      // Job was still created — client can retry via /api/jobs/:id/pay
    }
  }

  return Response.json({
    jobId: job.id,
    pages: breakdown.selected_pages,
    totalPages,
    pricePaise: breakdown.price_paise,
    breakdown,
    paymentMethod,
    ...(orderResult ?? {}),
  });
}
