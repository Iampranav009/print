import { describe, it, expect } from "vitest";
import nextConfig from "../next.config";
import {
  effectiveCollate,
  effectiveQuality,
  initialPaymentMethod,
  isColorUnavailable,
  normalizePageRange,
  shouldReuploadAndRetry,
} from "../lib/print-job-client";
import { sanitizeKioskEvent, type KioskEvent } from "../lib/kiosk-events";
import { MAX_TOTAL_PAGES, parsePageRange } from "../lib/pricing";

describe("B-04 security headers", () => {
  it("adds a non-enforcing CSP and keeps frame-ancestors enforced", async () => {
    const rules = await nextConfig.headers!();
    const all = rules.find((r) => r.source === "/:path*")!.headers;
    const get = (k: string) => all.find((h) => h.key === k)?.value ?? "";
    expect(get("Content-Security-Policy")).toBe("frame-ancestors 'none'");
    const ro = get("Content-Security-Policy-Report-Only");
    expect(ro).toContain("https://sdk.cashfree.com");
    expect(ro).toContain("https://*.supabase.co");
    expect(ro).toContain("wss://*.supabase.co");
    expect(ro).toContain("https://tile.openstreetmap.org");
    expect(ro).toMatch(/worker-src[^;]*blob:/);
    expect(ro).toContain("object-src 'none'");
  });
});

describe("A-01 retry decision", () => {
  it("retries once only for a purged raw upload", () => {
    expect(shouldReuploadAndRetry(404, "File not found in storage", false)).toBe(true);
    expect(shouldReuploadAndRetry(404, "File not found in storage", true)).toBe(false);
    expect(shouldReuploadAndRetry(404, "Shop not found", false)).toBe(false);
    expect(shouldReuploadAndRetry(500, "File not found", false)).toBe(false);
    expect(shouldReuploadAndRetry(404, undefined, false)).toBe(false);
  });
});

describe("A-05/A-06/A-09/task 11 helpers", () => {
  it("colour unavailable from printer caps or shop toggle", () => {
    expect(isColorUnavailable({ color: false }, { color_enabled: true })).toBe(true);
    expect(isColorUnavailable({ color: true }, { color_enabled: false })).toBe(true);
    expect(isColorUnavailable({ color: true }, { color_enabled: true })).toBe(false);
    expect(isColorUnavailable(null, undefined)).toBe(false);
  });
  it("normalises the page range identically everywhere", () => {
    expect(normalizePageRange(true, "  1-3 ")).toBe("1-3");
    expect(normalizePageRange(true, "   ")).toBeNull();
    expect(normalizePageRange(false, "1-3")).toBeNull();
  });
  it("defaults payment method from the shop preference when allowed", () => {
    expect(initialPaymentMethod({ cash_payments_enabled: true, default_payment_method: "cash" })).toBe("cash");
    expect(initialPaymentMethod({ cash_payments_enabled: false, default_payment_method: "cash" })).toBe("online");
    expect(initialPaymentMethod({ online_payments_enabled: false, cash_payments_enabled: true })).toBe("cash");
    expect(initialPaymentMethod({ cash_payments_enabled: true, default_payment_method: "online" })).toBe("online");
  });
  it("never sends collate/quality the printer does not offer", () => {
    expect(effectiveCollate(false, { collate: false })).toBe(true);
    expect(effectiveCollate(false, { collate: true })).toBe(false);
    expect(effectiveQuality("high", { quality: ["normal"] })).toBe("normal");
    expect(effectiveQuality("draft", { quality: ["draft", "normal", "high"] })).toBe("draft");
    expect(effectiveQuality("high", { quality: ["draft"] })).toBe("draft");
  });
});

describe("B-03 kiosk broadcast sanitising", () => {
  it("strips file names and amounts from every event", () => {
    const evt = { type: "payment:success", jobId: "j", amountPaise: 500, fileName: "passport.pdf", sentAt: "t" } as KioskEvent;
    const out = sanitizeKioskEvent(evt) as unknown as Record<string, unknown>;
    expect(out).not.toHaveProperty("fileName");
    expect(out).not.toHaveProperty("amountPaise");
    expect(out.jobId).toBe("j");
  });
});

describe("B-06 page cap", () => {
  it("is 1000 and enforced by parsePageRange", () => {
    expect(MAX_TOTAL_PAGES).toBe(1000);
    expect(() => parsePageRange("1-5", MAX_TOTAL_PAGES + 1)).toThrow();
  });
});
