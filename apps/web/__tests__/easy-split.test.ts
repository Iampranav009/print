import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { buildVendorBody, createOrder, createRefund } from "@/lib/cashfree";
import { pickSplitVendor } from "@/lib/vendor-settlement";
import { calculateVendorPayoutBalance } from "@/lib/payout-balance";
import { buildSeries, parseRange, periodTotals } from "@/lib/revenue-series";

const SHOP = "22222222-2222-2222-2222-222222222222";
const base = { name: "Ravi", email: "r@x.in", phone: "+919876543210", pan: "ABCDE1234F", upiId: "ravi@upi" };

describe("Easy Split vendor body", () => {
  it("sends UPI only when there is no bank account", () => {
    const body = buildVendorBody(SHOP, base);
    expect(body.vendor_id).toBe("shop_22222222222222222222222222222222");
    expect(body).toHaveProperty("upi", { vpa: "ravi@upi", account_holder: "Ravi" });
    expect(body).not.toHaveProperty("bank");
    expect(body.phone).toBe("9876543210");
    expect(body.schedule_option).toBe(1);
    expect(body.kyc_details.pan).toBe("ABCDE1234F");
  });
  it("prefers the bank account and never sends both", () => {
    const body = buildVendorBody(SHOP, { ...base, accountHolder: "Ravi K", accountNumber: "123456", ifsc: "SBIN0001234" });
    expect(body).toHaveProperty("bank", { account_number: "123456", account_holder: "Ravi K", ifsc: "SBIN0001234" });
    expect(body).not.toHaveProperty("upi");
  });
});

describe("split vendor choice", () => {
  const active = { cashfree_vendor_id: "shop_x", cashfree_status: "ACTIVE", verified: true };
  it("splits only to a verified ACTIVE vendor of a live, not-held shop", () => {
    expect(pickSplitVendor({ payouts_on_hold: false, virtual_mode: false }, active)).toBe("shop_x");
    expect(pickSplitVendor({ payouts_on_hold: true }, active)).toBeNull();
    expect(pickSplitVendor({ virtual_mode: true }, active)).toBeNull();
    expect(pickSplitVendor({}, { ...active, verified: false })).toBeNull();
    expect(pickSplitVendor({}, { ...active, cashfree_status: "IN_BANK_VALIDATION" })).toBeNull();
    expect(pickSplitVendor({}, null)).toBeNull();
    expect(pickSplitVendor(null, active)).toBeNull();
  });
});

describe("Cashfree order and refund bodies", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    process.env.CASHFREE_APP_ID = "app";
    process.env.CASHFREE_SECRET_KEY = "secret";
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("splits the full locked price to the vendor and tags the order", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ order_id: "o", payment_session_id: "s" })));
    await createOrder("11111111-1111-1111-1111-111111111111", 1250, undefined, "shop_x");
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.order_splits).toEqual([{ vendor_id: "shop_x", amount: 12.5 }]);
    expect(body.order_tags.split_vendor_id).toBe("shop_x");
  });
  it("creates no split without a vendor", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ order_id: "o", payment_session_id: "s" })));
    await createOrder("11111111-1111-1111-1111-111111111111", 1250);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.order_splits).toBeUndefined();
    expect(body.order_tags.split_vendor_id).toBeUndefined();
  });
  it("refunds a split order from the vendor's share", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ order_splits: [{ vendor_id: "shop_x", amount: 12.5 }] })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ refund_id: "j", refund_status: "PENDING" })));
    await createRefund("o", 1250, "j");
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).refund_splits).toEqual([{ vendor_id: "shop_x", amount: 12.5 }]);
  });
  it("refunds an unsplit order without refund_splits", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ order_splits: [] })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ refund_id: "j", refund_status: "SUCCESS" })));
    await createRefund("o", 1250, "j");
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).refund_splits).toBeUndefined();
  });
});

describe("manual payout balance with auto-settlement and hold", () => {
  const jobs = [
    { price_paise: 1000, payment_method: "online", split_vendor_id: "shop_x" },
    { price_paise: 500, payment_method: "online", split_vendor_id: null },
    { price_paise: 300, payment_method: "cash" },
  ];
  it("excludes Cashfree-settled jobs from what HIMMER owes", () => {
    const b = calculateVendorPayoutBalance({ jobs, requests: [], hasBank: true, bankVerified: true });
    expect(b.auto_settled_paise).toBe(1000);
    expect(b.available_paise).toBe(500);
    expect(b.gross_revenue_paise).toBe(1800);
  });
  it("owes nothing while on hold", () => {
    const b = calculateVendorPayoutBalance({ jobs, requests: [], hasBank: true, bankVerified: true, onHold: true });
    expect(b.available_paise).toBe(0);
    expect(b.payouts_on_hold).toBe(true);
  });
});

describe("revenue series (IST)", () => {
  const rows = [
    { created_at: "2026-12-01T20:00:00Z", price_paise: 100, pages: 2, copies: 1, color: true }, // Dec 2 IST
    { created_at: "2026-12-08T05:00:00Z", price_paise: 200, pages: 1, copies: 3, color: false },
    { created_at: "2026-11-30T10:00:00Z", price_paise: 400, pages: 1, copies: 1, color: false },
  ];
  it("validates ranges", () => {
    expect(typeof parseRange("2026-12-10", "2026-12-01", "day")).toBe("string");
    expect(typeof parseRange("2020-01-01", "2026-12-01", "day")).toBe("string");
    expect(typeof parseRange("bad", "2026-12-01", "day")).toBe("string");
    expect(typeof parseRange("2026-12-01", "2026-12-02", "year")).toBe("string");
    const r = parseRange("2026-12-01", "2026-12-01", "day");
    expect(r).toMatchObject({ since: "2026-11-30T18:30:00.000Z", until: "2026-12-01T18:30:00.000Z" });
  });
  it("day, week and month buckets all add up to the same total", () => {
    for (const g of ["day", "week", "month"] as const) {
      const s = buildSeries(rows, "2026-11-30", "2026-12-12", g);
      expect(s.reduce((a, b) => a + b.revenue_paise, 0)).toBe(700);
    }
    const days = buildSeries(rows, "2026-11-30", "2026-12-12", "day");
    expect(days).toHaveLength(13);
    expect(days.find((b) => b.bucket === "2026-12-02")).toMatchObject({ revenue_paise: 100, color_prints: 2 });
    expect(buildSeries(rows, "2026-11-30", "2026-12-12", "week").map((b) => b.bucket)).toEqual(["2026-11-30", "2026-12-07"]);
    expect(buildSeries(rows, "2026-11-30", "2026-12-12", "month").map((b) => b.bucket)).toEqual(["2026-11", "2026-12"]);
  });
  it("period totals use the IST calendar", () => {
    const t = periodTotals(rows, new Date("2026-12-08T10:00:00Z"));
    expect(t).toMatchObject({ today_paise: 200, week_paise: 200, month_paise: 300, lifetime_paise: 700, lifetime_prints: 6 });
  });
});

describe("held earnings age", () => {
  const jobs = [
    { price_paise: 300, payment_method: "online", created_at: "2026-11-01T10:00:00Z" },
    { price_paise: 500, payment_method: "online", created_at: "2026-11-05T10:00:00Z" },
    { price_paise: 900, payment_method: "online", split_vendor_id: "shop_x", created_at: "2026-10-01T10:00:00Z" },
  ];
  it("points at the oldest order not yet covered by a payout request", () => {
    expect(calculateVendorPayoutBalance({ jobs, requests: [], hasBank: true, bankVerified: true }).held_since).toBe("2026-11-01T10:00:00Z");
    const partly = calculateVendorPayoutBalance({ jobs, requests: [{ status: "paid", amount_paise: 300 }], hasBank: true, bankVerified: true });
    expect(partly.held_since).toBe("2026-11-05T10:00:00Z");
    expect(partly.available_paise).toBe(500);
    const all = calculateVendorPayoutBalance({ jobs, requests: [{ status: "pending", amount_paise: 800 }], hasBank: true, bankVerified: true });
    expect(all.held_since).toBeNull();
  });
});
