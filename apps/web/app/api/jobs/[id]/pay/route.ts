import { getSupabase } from "@/lib/supabase";
import { authorizeJobAccess } from "@/lib/jobs";
import { createOrder, isCashfreeProduction } from "@/lib/cashfree";
import { NextRequest } from "next/server";
import { splitVendorForShop } from "@/lib/vendor-settlement";
import { primaryPrinters, printerProblem, PRINTER_OFFLINE_MESSAGE } from "@/lib/printer-online";

const PAYABLE_STATUSES = ["priced", "awaiting_payment", "payment_failed"];

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const access = await authorizeJobAccess(id);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }

  const { job, user } = access;
  const supabase = getSupabase();

  if (!PAYABLE_STATUSES.includes(job.status)) {
    return Response.json(
      { error: `Cannot pay for job in status: ${job.status}` },
      { status: 400 }
    );
  }
  if (job.payment_method === "cash") {
    return Response.json({ error: "Cash jobs are confirmed by the shop counter." }, { status: 400 });
  }
  if (job.shop_virtual_mode && isCashfreeProduction()) {
    return Response.json(
      { error: "Real-money online payments are disabled while test mode is active." },
      { status: 403 }
    );
  }

  const printer = (await primaryPrinters(supabase, [job.shop_id])).get(job.shop_id);
  if (printerProblem(printer, job.shop_virtual_mode) !== null) {
    return Response.json({ error: PRINTER_OFFLINE_MESSAGE, code: "PRINTER_OFFLINE" }, { status: 503 });
  }

  const splitVendorId = await splitVendorForShop(supabase, job.shop_id);
  const order = await createOrder(id, job.price_paise, {
    phone: user.phone ?? (user.user_metadata?.contact_phone as string | undefined),
    email: user.email,
    name: typeof user.user_metadata?.full_name === "string"
      ? user.user_metadata.full_name
      : typeof user.user_metadata?.name === "string"
        ? user.user_metadata.name
        : undefined,
  }, splitVendorId);

  const { data: updatedJob, error: jobUpdateErr } = await supabase
    .from("print_jobs")
    .update({
      razorpay_order_id: order.orderId,
      status: "awaiting_payment",
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .in("status", PAYABLE_STATUSES)
    .select("id")
    .maybeSingle();

  if (jobUpdateErr || !updatedJob) {
    console.error("[jobs/pay] print_jobs update failed", jobUpdateErr);
    return Response.json({ error: "Could not update job payment order" }, { status: 409 });
  }

  const { error: paymentUpsertErr } = await supabase
    .from("payments")
    .upsert(
      {
        print_job_id: id,
        razorpay_order_id: order.orderId,
        razorpay_payment_id: null,
        amount_paise: job.price_paise,
        status: "pending",
        payment_method: "online",
      },
      { onConflict: "print_job_id" }
    );

  if (paymentUpsertErr) {
    console.error("[jobs/pay] payments upsert failed", paymentUpsertErr);
    return Response.json({ error: "Could not record payment order" }, { status: 500 });
  }

  return Response.json({
    orderId: order.orderId,
    paymentSessionId: order.paymentSessionId,
    cashfreeMode: isCashfreeProduction() ? "production" : "sandbox",
    amount: job.price_paise,
    currency: "INR",
  });
}
