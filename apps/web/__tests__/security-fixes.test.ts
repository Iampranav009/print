import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import {
  detectMimeFromMagicBytes,
  isValidUploadPath,
  readCheckedBlobBytes,
} from "../lib/upload-security";
import { verifyWebhookPaymentAmountAndCurrency } from "../lib/cashfree";
import { calculateVendorPayoutBalance } from "../lib/payout-balance";
import { safeAuthNext, getAuthOrigin } from "../lib/auth-navigation";
import { computePrice, MAX_TOTAL_PAGES, parsePageRange } from "../lib/pricing";
import type { Pricing, PrintOptions } from "@printbuddy/shared";

const mockGetClaims = vi.fn(async () => ({
  data: { claims: { sub: "user-123" } as { sub: string } | null },
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: {
      getClaims: () => mockGetClaims(),
    },
  }),
}));

describe("upload security: magic-byte sniffing & filePath validation", () => {
  it("sniffs PDF, JPEG, and PNG magic bytes and rejects other payloads", () => {
    expect(detectMimeFromMagicBytes(new TextEncoder().encode("%PDF-1.7\n"))).toBe(
      "application/pdf"
    );
    expect(detectMimeFromMagicBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(
      "image/jpeg"
    );
    expect(
      detectMimeFromMagicBytes(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])
      )
    ).toBe("image/png");

    // Reject HTML, executable, or empty bytes even if extension claims .pdf
    expect(detectMimeFromMagicBytes(new TextEncoder().encode("<html><script>"))).toBeNull();
    expect(detectMimeFromMagicBytes(new Uint8Array([0x4d, 0x5a, 0x90, 0x00]))).toBeNull();
    expect(detectMimeFromMagicBytes(new Uint8Array([]))).toBeNull();
  });

  it("enforces max size before calling blob.arrayBuffer()", async () => {
    const arrayBufferSpy = vi.fn(async () => new ArrayBuffer(10));
    const oversizedBlob = {
      size: 60 * 1024 * 1024,
      arrayBuffer: arrayBufferSpy,
    } as unknown as Blob;

    const res = await readCheckedBlobBytes(oversizedBlob, 50 * 1024 * 1024);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(413);
    expect(arrayBufferSpy).not.toHaveBeenCalled();
  });

  it("validates filePath shape, rejects traversal, and checks shop prefix", () => {
    const shopA = "11111111-1111-1111-1111-111111111111";
    const shopB = "22222222-2222-2222-2222-222222222222";
    const fileUuid = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";

    expect(isValidUploadPath(`virtual/${fileUuid}.pdf`, shopA)).toBe(true);
    expect(isValidUploadPath(`${shopA}/${fileUuid}.jpg`, shopA)).toBe(true);
    expect(isValidUploadPath(`${shopA}/${fileUuid}.png`, shopA)).toBe(true);

    // Cross-shop path rejected
    expect(isValidUploadPath(`${shopB}/${fileUuid}.pdf`, shopA)).toBe(false);

    // Traversal, backslashes, wrong extension, arbitrary folders rejected
    expect(isValidUploadPath(`../${fileUuid}.pdf`, shopA)).toBe(false);
    expect(isValidUploadPath(`${shopA}/../${fileUuid}.pdf`, shopA)).toBe(false);
    expect(isValidUploadPath(`${shopA}\\${fileUuid}.pdf`, shopA)).toBe(false);
    expect(isValidUploadPath(`${shopA}/${fileUuid}.html`, shopA)).toBe(false);
    expect(isValidUploadPath(`other/${fileUuid}.pdf`)).toBe(false);
  });
});

describe("Cashfree webhook payment amount & currency verification", () => {
  it("accepts exact INR amount matching price_paise", () => {
    expect(
      verifyWebhookPaymentAmountAndCurrency(
        { payment_amount: 19.99, payment_currency: "INR" },
        1999
      )
    ).toEqual({ ok: true });
    expect(
      verifyWebhookPaymentAmountAndCurrency(
        { payment_amount: "120.00", payment_currency: "inr" },
        12000
      )
    ).toEqual({ ok: true });
  });

  it("rejects mismatched amount or non-INR currency", () => {
    const badAmount = verifyWebhookPaymentAmountAndCurrency(
      { payment_amount: 1.0, payment_currency: "INR" },
      1999
    );
    expect(badAmount.ok).toBe(false);

    const badCurrency = verifyWebhookPaymentAmountAndCurrency(
      { payment_amount: 19.99, payment_currency: "USD" },
      1999
    );
    expect(badCurrency.ok).toBe(false);

    const zeroAmount = verifyWebhookPaymentAmountAndCurrency(
      { payment_amount: 0, payment_currency: "INR" },
      0
    );
    expect(zeroAmount.ok).toBe(false);
  });
});

describe("vendor payout balance calculation", () => {
  it("computes gross online-only available balance with default 0% fee and active request amounts", () => {
    const res = calculateVendorPayoutBalance({
      jobs: [
        { price_paise: 10_000, payment_method: "online" },
        { price_paise: 5_000, payment_method: "cash" },
      ],
      requests: [
        { status: "pending", amount_paise: 2_000, net_payout_paise: 2_000 },
        { status: "paid", amount_paise: 3_000, net_payout_paise: 3_000 },
        { status: "rejected", amount_paise: 4_000, net_payout_paise: 4_000 },
      ],
      hasBank: true,
      bankVerified: true,
    });

    expect(res.platform_fee_bps).toBe(0);
    expect(res.online_collection_paise).toBe(10_000);
    expect(res.cash_collection_paise).toBe(5_000);
    expect(res.lifetime_available_paise).toBe(10_000);
    expect(res.already_requested_paise).toBe(5_000);
    expect(res.available_paise).toBe(5_000);
  });

  it("derives platform_fee_bps from commissionRate and sums gross amount_paise so fee is never double-charged", () => {
    const res = calculateVendorPayoutBalance({
      jobs: [{ price_paise: 10_000, payment_method: "online" }],
      requests: [{ status: "pending", amount_paise: 10_000, net_payout_paise: 9_800 }],
      hasBank: true,
      bankVerified: true,
      commissionRate: 0.02,
    });

    expect(res.platform_fee_bps).toBe(200);
    expect(res.lifetime_available_paise).toBe(10_000);
    expect(res.already_requested_paise).toBe(10_000);
    expect(res.available_paise).toBe(0);
  });
});

describe("safeAuthNext & proxy redirect safety", () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
  });

  it("rejects protocol-relative, backslash, control-char, and external targets", () => {
    expect(safeAuthNext("//evil.com")).toBe("/app/print");
    expect(safeAuthNext("/\\evil.com")).toBe("/app/print");
    expect(safeAuthNext("/\t/evil.com")).toBe("/app/print");
    expect(safeAuthNext("https://evil.com/steal")).toBe("/app/print");
    expect(safeAuthNext("/vendor/login?next=/vendor&extra=1?2", "/vendor")).toBe(
      "/vendor/login?next=/vendor&extra=1?2"
    );
  });

  it("proxy rejects //evil.com and preserves full query strings on /login and /vendor/login", async () => {
    const { proxy } = await import("../proxy");

    const evilReq = new NextRequest(
      "https://www.himmer.in/login?next=%2F%2Fevil.com%2Fphish"
    );
    const evilRes = await proxy(evilReq);
    expect(evilRes.status).toBe(307);
    expect(evilRes.headers.get("location")).toBe("https://www.himmer.in/app/print");

    const vendorQueryReq = new NextRequest(
      "https://www.himmer.in/vendor/login?next=%2Fvendor%2Fprinter%3Ftab%3D1%26q%3Da%3Fb"
    );
    const vendorRes = await proxy(vendorQueryReq);
    expect(vendorRes.status).toBe(307);
    expect(vendorRes.headers.get("location")).toBe(
      "https://www.himmer.in/vendor/printer?tab=1&q=a?b"
    );
  });

  it("getAuthOrigin prefers NEXT_PUBLIC_APP_URL and ignores forwarded headers", () => {
    const prevUrl = process.env.NEXT_PUBLIC_APP_URL;
    process.env.NEXT_PUBLIC_APP_URL = "https://www.himmer.in/some/path";
    expect(getAuthOrigin("https://evil.attacker.com")).toBe("https://www.himmer.in");
    if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = prevUrl;
  });
  it("FE-01: sets x-pathname and avoids redirect loops on vendor public/onboarding/claim routes", async () => {
    const { proxy } = await import("../proxy");
    for (const p of [
      "/vendor/login",
      "/vendor/onboarding",
      "/vendor/claim",
      "/vendor/privacy",
      "/vendor/terms",
    ]) {
      const req = new NextRequest(`https://www.himmer.in${p}`);
      const res = await proxy(req);
      // When authenticated (mocked above): /vendor/login redirects to /vendor;
      // /vendor/onboarding, /vendor/claim, /vendor/privacy, /vendor/terms pass through (200)
      // with x-pathname propagated onto the forwarded request headers.
      if (p === "/vendor/login") {
        expect(res.status).toBe(307);
        expect(res.headers.get("location")).toBe("https://www.himmer.in/vendor");
      } else {
        expect(res.status).toBe(200);
        expect(res.headers.get("x-middleware-request-x-pathname")).toBe(p);
      }
    }
  });

  it("keeps /vendor portal routes gated when unauthenticated while allowing /vendor/privacy and /vendor/terms", async () => {
    const { proxy } = await import("../proxy");
    mockGetClaims.mockResolvedValue({ data: { claims: null } });
    try {
      for (const p of ["/vendor", "/vendor/printer", "/vendor/onboarding", "/vendor/claim"]) {
        const res = await proxy(new NextRequest(`https://www.himmer.in${p}`));
        expect(res.status).toBe(307);
        expect(res.headers.get("location")).toBe(
          `https://www.himmer.in/vendor/login?next=${encodeURIComponent(p)}`
        );
      }
      for (const p of ["/vendor/privacy", "/vendor/terms"]) {
        const res = await proxy(new NextRequest(`https://www.himmer.in${p}`));
        expect(res.status).toBe(200);
      }
    } finally {
      mockGetClaims.mockResolvedValue({ data: { claims: { sub: "user-123" } } });
    }
  });
});

describe("page range & totalPages caps", () => {
  const pricing: Pricing = {
    bw_page_paise: 100,
    color_page_paise: 500,
    a3_multiplier: 2,
    duplex_factor: 1,
    min_charge_paise: 100,
    media_type_surcharges: {},
  };
  const opts: PrintOptions = {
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

  it("merges large intervals without iterating and enforces MAX_TOTAL_PAGES", () => {
    expect(parsePageRange("1-500,250-1000", MAX_TOTAL_PAGES)).toBe(MAX_TOTAL_PAGES);
    expect(() => parsePageRange("1-10", MAX_TOTAL_PAGES + 1)).toThrow();
    expect(() => computePrice(pricing, opts, 1e9)).toThrow();
    const tooManySegments = Array.from({ length: 201 }, (_, i) => String(i + 1)).join(",");
    expect(() => parsePageRange(tooManySegments, 500)).toThrow();
  });
});
