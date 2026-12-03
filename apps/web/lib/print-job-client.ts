// Small pure helpers for the customer print page, kept out of the component so
// they can be unit-tested.

import type { PrinterCapabilities } from "@printbuddy/shared";

// POST /api/jobs deletes the raw upload once the .layout.pdf exists (documents
// must stay ephemeral). If the customer then changes options or payment method
// the old path is gone: re-upload from the in-memory File and retry once.
export function shouldReuploadAndRetry(
  status: number,
  message: string | undefined,
  alreadyRetried: boolean
): boolean {
  return !alreadyRetried && status === 404 && /file not found/i.test(message ?? "");
}

// Same normalisation for preview, price quote and job creation.
export function normalizePageRange(useCustomRange: boolean, pageRange: string): string | null {
  return useCustomRange ? pageRange.trim() || null : null;
}

type Features = { color_enabled?: boolean; duplex_enabled?: boolean } | undefined;

export function isColorUnavailable(caps: Pick<PrinterCapabilities, "color"> | null | undefined, features: Features): boolean {
  return features?.color_enabled === false || caps?.color === false;
}

// Collate / quality are only offered when the printer advertises them; never
// send a value the printer cannot honour (the Windows agent rejects them).
export function effectiveCollate(collate: boolean, caps: Pick<PrinterCapabilities, "collate"> | null | undefined): boolean {
  return caps?.collate === false ? true : collate;
}

export function effectiveQuality(quality: string, caps: Pick<PrinterCapabilities, "quality"> | null | undefined): string {
  const offered = caps?.quality as string[] | undefined;
  if (!offered || offered.length === 0 || offered.includes(quality)) return quality;
  return offered.includes("normal") ? "normal" : offered[0];
}

export function initialPaymentMethod(
  shop: { online_payments_enabled?: boolean; cash_payments_enabled?: boolean; default_payment_method?: "online" | "cash" }
): "online" | "cash" {
  const onlineOn = shop.online_payments_enabled !== false;
  const cashOn = shop.cash_payments_enabled ?? false;
  if (!onlineOn && cashOn) return "cash";
  if (shop.default_payment_method === "cash" && cashOn) return "cash";
  return "online";
}
