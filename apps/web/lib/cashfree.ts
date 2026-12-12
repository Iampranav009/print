import crypto from "crypto";

// Cashfree Payment Gateway (PG API v2023-08-01) over plain fetch — no SDK needed.
const API_VERSION = "2023-08-01";

export type RefundStatus = "pending" | "processed" | "failed";

export function isCashfreeProduction() {
  return process.env.CASHFREE_ENV === "production";
}

function baseUrl() {
  return isCashfreeProduction() ? "https://api.cashfree.com/pg" : "https://sandbox.cashfree.com/pg";
}

function credentials() {
  const appId = process.env.CASHFREE_APP_ID;
  const secret = process.env.CASHFREE_SECRET_KEY;
  if (!appId || !secret) throw new Error("Missing CASHFREE_APP_ID or CASHFREE_SECRET_KEY");
  return { appId, secret };
}

async function cashfree<T>(path: string, init: { method: "GET" | "POST" | "PATCH"; body?: unknown }): Promise<T> {
  const { appId, secret } = credentials();
  const res = await fetch(`${baseUrl()}${path}`, {
    method: init.method,
    headers: {
      "Content-Type": "application/json",
      "x-api-version": API_VERSION,
      "x-client-id": appId,
      "x-client-secret": secret,
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = redactSensitive(String((data as { message?: string }).message ?? res.statusText)).slice(0, 300);
    throw new Error(`Cashfree ${init.method} ${path} failed (${res.status}): ${message}`);
  }
  return data as T;
}

/** Hides account numbers, PANs, emails and UPI ids that Cashfree may echo back in an error message. */
export function redactSensitive(text: string): string {
  return text
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/g, "[redacted]")
    .replace(/\b[A-Z]{5}[0-9]{4}[A-Z]\b/gi, "[redacted]")
    .replace(/\d{6,}/g, "[redacted]");
}

const rupees = (paise: number) => Number((paise / 100).toFixed(2));

interface CustomerInfo {
  phone?: string | null;
  email?: string | null;
  name?: string | null;
}

/** Creates a Cashfree order for a print job. Returns our order id + the checkout session id. */
function assertPaise(amountPaise: number) {
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) throw new Error(`Invalid amount: ${amountPaise} paise`);
}

export async function createOrder(jobId: string, amountPaise: number, customer?: CustomerInfo, splitVendorId?: string | null) {
  assertPaise(amountPaise);
  const compactId = jobId.replace(/-/g, "");
  // Suffix keeps order_id unique if a job ever needs a second order (max 50 chars).
  const orderId = `job_${compactId}_${Date.now().toString(36)}`;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
  const order = await cashfree<{ order_id: string; payment_session_id: string }>("/orders", {
    method: "POST",
    body: {
      order_id: orderId,
      order_amount: rupees(amountPaise),
      order_currency: "INR",
      customer_details: {
        customer_id: `cust_${compactId}`,
        customer_phone: (() => {
          const digits = customer?.phone?.replace(/^\+?91/, "").replace(/\D/g, "") ?? "";
          return /^\d{10}$/.test(digits) ? digits : "9999999999";
        })(),
        ...(customer?.email ? { customer_email: customer.email } : {}),
        ...(customer?.name ? { customer_name: customer.name } : {}),
      },
      order_meta: appUrl?.startsWith("https://")
        ? { notify_url: `${appUrl}/api/webhooks/cashfree` }
        : undefined,
      order_tags: splitVendorId ? { job_id: jobId, split_vendor_id: splitVendorId } : { job_id: jobId },
      // Easy Split: 100% to the shop (no platform commission); Cashfree settles it to the vendor.
      ...(splitVendorId ? { order_splits: [{ vendor_id: splitVendorId, amount: rupees(amountPaise) }] } : {}),
    },
  });
  return { orderId: order.order_id, paymentSessionId: order.payment_session_id };
}

/** Creates a Cashfree order for a vendor subscription. order_id = sub_<compactShopId>_<base36ts> (<= 50 chars). */
export async function createSubscriptionOrder(
  shopId: string,
  subscriptionOrderId: string,
  amountPaise: number,
  customer?: CustomerInfo
) {
  const compactId = shopId.replace(/-/g, "");
  const orderId = `sub_${compactId}_${Date.now().toString(36)}`;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
  const order = await cashfree<{ order_id: string; payment_session_id: string }>("/orders", {
    method: "POST",
    body: {
      order_id: orderId,
      order_amount: rupees(amountPaise),
      order_currency: "INR",
      customer_details: {
        customer_id: `shop_${compactId}`,
        customer_phone: (() => {
          const digits = customer?.phone?.replace(/^\+?91/, "").replace(/\D/g, "") ?? "";
          return /^\d{10}$/.test(digits) ? digits : "9999999999";
        })(),
        ...(customer?.email ? { customer_email: customer.email } : {}),
        ...(customer?.name ? { customer_name: customer.name } : {}),
      },
      order_meta: appUrl?.startsWith("https://")
        ? { notify_url: `${appUrl}/api/webhooks/cashfree` }
        : undefined,
      order_tags: { subscription_order_id: subscriptionOrderId },
    },
  });
  return { orderId: order.order_id, paymentSessionId: order.payment_session_id };
}

/** Maps Cashfree refund states onto the statuses already stored in payments.refund_status. */
export function mapRefundStatus(status: string | undefined): RefundStatus {
  if (status === "SUCCESS") return "processed";
  if (status === "CANCELLED") return "failed";
  return "pending"; // PENDING, ONHOLD
}

export const WEBHOOK_MAX_AGE_MS = 5 * 60_000;
export const WEBHOOK_MAX_FUTURE_MS = 60_000;

/**
 * Validates that a numeric webhook timestamp header is within the replay window.
 * Supports 13-digit millisecond epochs (Cashfree PG) and 10-digit second epochs.
 */
export function isWebhookTimestampFresh(timestamp: string, nowMs = Date.now()): boolean {
  if (!/^\d+$/.test(timestamp)) return false;
  const raw = Number(timestamp);
  if (!Number.isSafeInteger(raw) || raw <= 0) return false;
  const tsMs = raw < 1e12 ? raw * 1000 : raw;
  return nowMs - tsMs <= WEBHOOK_MAX_AGE_MS && tsMs - nowMs <= WEBHOOK_MAX_FUTURE_MS;
}

/** Deterministic Cashfree refund_id per order (<= 40 chars) so duplicate-order refunds never collide with failure refunds. */
export function refundIdForOrder(orderId: string): string {
  return `rf_${crypto.createHash("sha256").update(orderId).digest("hex").slice(0, 32)}`;
}

/** Refunds a paid order. refund_id is derived from orderId, so retries on the same order are idempotent without colliding across orders for the same job. */
/** The Easy Split vendor an order was created with, read back from Cashfree (null = unsplit). */
export async function splitVendorOfOrder(orderId: string): Promise<string | null> {
  const order = await cashfree<{ order_splits?: { vendor_id?: string }[] | null }>(
    `/orders/${encodeURIComponent(orderId)}`,
    { method: "GET" }
  );
  return order.order_splits?.find((s) => s.vendor_id)?.vendor_id ?? null;
}

export async function createRefund(orderId: string, amountPaise: number, jobId: string) {
  void jobId;
  assertPaise(amountPaise);
  // A split order must take the money back from the vendor's share, not from HIMMER's balance.
  const vendorId = await splitVendorOfOrder(orderId);
  const refund = await cashfree<{ refund_id: string; refund_status: string }>(
    `/orders/${encodeURIComponent(orderId)}/refunds`,
    {
      method: "POST",
      body: {
        refund_amount: rupees(amountPaise),
        refund_id: refundIdForOrder(orderId),
        refund_note: "Print failed",
        refund_speed: "STANDARD",
        ...(vendorId ? { refund_splits: [{ vendor_id: vendorId, amount: rupees(amountPaise) }] } : {}),
      },
    }
  );
  return { id: refund.refund_id, status: mapRefundStatus(refund.refund_status) };
}

/** Returns the refund for this order/refund id, or null if Cashfree has none. */
export async function fetchRefund(orderId: string, refundId: string) {
  try {
    const refund = await cashfree<{ refund_id: string; refund_status: string }>(
      `/orders/${encodeURIComponent(orderId)}/refunds/${encodeURIComponent(refundId)}`,
      { method: "GET" }
    );
    return { id: refund.refund_id, status: mapRefundStatus(refund.refund_status) };
  } catch (error) {
    if (error instanceof Error && error.message.includes("(404)")) return null;
    throw error;
  }
}

// ---- Easy Split vendors ----

export type VendorStatus = string; // ACTIVE, IN_BANK_VALIDATION, BANK_VALIDATION_FAILED, BLOCKED, ...

/** Our Cashfree vendor id for a shop: deterministic, so retries update the same vendor. */
export function vendorIdForShop(shopId: string) {
  return `shop_${shopId.replace(/-/g, "")}`;
}

export interface VendorDetails {
  name: string;
  email: string;
  phone: string;
  pan: string;
  upiId: string;
  accountHolder?: string | null;
  accountNumber?: string | null;
  ifsc?: string | null;
}

/** Cashfree takes a bank account OR a UPI VPA, never both: bank when given (no UPI limits), else UPI. */
export function buildVendorBody(shopId: string, d: VendorDetails, status: "ACTIVE" | "BLOCKED" = "ACTIVE") {
  const holder = d.accountHolder?.trim() || d.name;
  const target = d.accountNumber && d.ifsc
    ? { bank: { account_number: d.accountNumber, account_holder: holder, ifsc: d.ifsc } }
    : { upi: { vpa: d.upiId, account_holder: holder } };
  const phone = d.phone.replace(/^\+?91/, "").replace(/\D/g, "");
  return {
    vendor_id: vendorIdForShop(shopId),
    status,
    name: d.name,
    email: d.email,
    phone,
    verify_account: true,
    dashboard_access: false,
    schedule_option: 1, // T+1 at 11 AM: refunds for failed prints come out before money settles.
    ...target,
    // shortcut: business_type is a fixed value; confirm it is in Cashfree's accepted list in sandbox.
    kyc_details: { account_type: "INDIVIDUAL", business_type: "Others", pan: d.pan },
  };
}

/** Creates the shop's Easy Split vendor, or updates it if it already exists. Returns Cashfree's status. */
export async function upsertVendor(
  shopId: string,
  details: VendorDetails,
  status: "ACTIVE" | "BLOCKED" = "ACTIVE"
): Promise<VendorStatus> {
  const body = buildVendorBody(shopId, details, status);
  try {
    const created = await cashfree<{ status?: string }>("/easy-split/vendors", { method: "POST", body });
    return created.status ?? "IN_BANK_VALIDATION";
  } catch (error) {
    if (!(error instanceof Error && /\((409|400)\)/.test(error.message) && /exist/i.test(error.message))) throw error;
    const { vendor_id, ...update } = body;
    const updated = await cashfree<{ status?: string }>(`/easy-split/vendors/${encodeURIComponent(vendor_id)}`, {
      method: "PATCH",
      body: update,
    });
    return updated.status ?? "IN_BANK_VALIDATION";
  }
}

/** Blocks (stops settlements to) or re-activates a vendor. Used by the admin payout hold. */
export async function setVendorActive(vendorId: string, active: boolean): Promise<VendorStatus> {
  const res = await cashfree<{ status?: string }>(`/easy-split/vendors/${encodeURIComponent(vendorId)}`, {
    method: "PATCH",
    body: { status: active ? "ACTIVE" : "BLOCKED" },
  });
  return res.status ?? (active ? "ACTIVE" : "BLOCKED");
}

/** Cashfree signs webhooks as base64(HMAC-SHA256(timestamp + rawBody, secret key)). */
export function verifyWebhookSignature(rawBody: string, signature: string, timestamp: string): boolean {
  const secret = process.env.CASHFREE_SECRET_KEY;
  if (!secret) throw new Error("Missing CASHFREE_SECRET_KEY");
  const expected = Buffer.from(crypto.createHmac("sha256", secret).update(timestamp + rawBody).digest("base64"));
  const given = Buffer.from(signature);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

/**
 * Verifies that a Cashfree payment webhook matches the job's locked price (in paise)
 * and uses INR currency.
 */
export function verifyWebhookPaymentAmountAndCurrency(
  payment: { payment_amount?: unknown; payment_currency?: unknown },
  expectedPaise: number
): { ok: true } | { ok: false; reason: string } {
  const currency =
    typeof payment.payment_currency === "string"
      ? payment.payment_currency.trim().toUpperCase()
      : "";
  if (currency !== "INR") {
    return { ok: false, reason: `Unexpected currency: ${currency || "missing"}` };
  }

  const amount = payment.payment_amount;
  const rawAmount = typeof amount === "number" || (typeof amount === "string" && amount.trim() !== "") ? Number(amount) : NaN;
  if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
    return { ok: false, reason: "Invalid payment amount" };
  }

  const paidPaise = Math.round(rawAmount * 100);
  if (paidPaise !== expectedPaise) {
    return {
      ok: false,
      reason: `Amount mismatch: expected ${expectedPaise} paise, received ${paidPaise} paise`,
    };
  }

  return { ok: true };
}
