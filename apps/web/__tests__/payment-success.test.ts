import { describe, it, expect, vi, beforeEach } from "vitest";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ tables: { print_jobs: [] as Row[], payments: [] as Row[] } as Record<string, Row[]> }));
const { createRefund, fetchRefund, refundFailedJob, broadcastToKiosk, splitVendorOfOrder } = vi.hoisted(() => ({
  splitVendorOfOrder: vi.fn(async (): Promise<string | null> => null),
  createRefund: vi.fn(),
  fetchRefund: vi.fn(),
  refundFailedJob: vi.fn(),
  broadcastToKiosk: vi.fn(),
}));

function query(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  let patch: Row | null = null;
  const run = () => {
    const rows = db.tables[table].filter((r) => filters.every((f) => f(r)));
    if (patch) rows.forEach((r) => Object.assign(r, patch));
    return rows;
  };
  const q: Record<string, unknown> = {
    select: () => q,
    update: (p: Row) => ((patch = p), q),
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
    in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), q),
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    then: (res: (v: unknown) => unknown) => res({ data: run(), error: null }),
  };
  return q;
}

vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({
    from: (table: string) => ({
      ...(query(table) as object),
      upsert: async (row: Row) => {
        const rows = db.tables[table];
        const existing = rows.find((r) => r.print_job_id === row.print_job_id);
        if (existing) Object.assign(existing, row);
        else rows.push({ ...row });
        return { error: null };
      },
    }),
  }),
}));
vi.mock("@/lib/cashfree", async () => {
  const actual = await vi.importActual<typeof import("@/lib/cashfree")>("@/lib/cashfree");
  return { ...actual, createRefund, fetchRefund, splitVendorOfOrder };
});
vi.mock("@/lib/refunds", () => ({ refundFailedJob }));
vi.mock("@/lib/kiosk-broadcast", () => ({ broadcastToKiosk }));
vi.mock("@/lib/virtual-print", () => ({ isVirtualShop: async () => false, advanceVirtualJob: vi.fn() }));

import { handlePaymentSuccess, jobIdFromOrder } from "../lib/payment-success";

const JOB = "11111111-2222-3333-4444-555555555555";
const COMPACT = JOB.replace(/-/g, "");
const ORDER_A = `job_${COMPACT}_aaa`;
const ORDER_B = `job_${COMPACT}_bbb`;

const success = (orderId: string, amountRupees = 12.5, tag = true) => ({
  payment: { cf_payment_id: 777, payment_status: "SUCCESS", payment_amount: amountRupees, payment_currency: "INR" },
  order: { order_id: orderId, ...(tag ? { order_tags: { job_id: JOB } } : {}) },
});

function seed(status: string, orderId: string | null) {
  db.tables.print_jobs = [{ id: JOB, status, shop_id: "shop-1", price_paise: 1250, file_path: "s/u/x.pdf", razorpay_order_id: orderId }];
  db.tables.payments = [{ print_job_id: JOB, razorpay_order_id: orderId, status: "pending" }];
}
const job = () => db.tables.print_jobs[0];
const payment = () => db.tables.payments[0];

beforeEach(() => {
  vi.clearAllMocks();
  createRefund.mockResolvedValue({ id: JOB, status: "pending" });
  fetchRefund.mockResolvedValue(null);
});

describe("jobIdFromOrder", () => {
  it("prefers a valid tag and falls back to the id embedded in the order id", () => {
    expect(jobIdFromOrder(ORDER_A, JOB)).toBe(JOB);
    expect(jobIdFromOrder(ORDER_A, "not-a-uuid")).toBe(JOB);
    expect(jobIdFromOrder(ORDER_A)).toBe(JOB);
    expect(jobIdFromOrder("sub_whatever")).toBeNull();
  });
});

describe("handlePaymentSuccess", () => {
  it("dispatches the job and captures the payment for its current order", async () => {
    seed("awaiting_payment", ORDER_A);
    const res = await handlePaymentSuccess(success(ORDER_A));
    expect(res.status).toBe(200);
    expect(job().status).toBe("dispatched");
    expect(payment()).toMatchObject({ status: "captured", razorpay_order_id: ORDER_A, razorpay_payment_id: "777" });
    expect(createRefund).not.toHaveBeenCalled();
  });

  it("V-03: pays the superseded first order after a retry created a second one - still prints", async () => {
    seed("awaiting_payment", ORDER_B);
    const res = await handlePaymentSuccess(success(ORDER_A));
    expect(res.status).toBe(200);
    expect(job()).toMatchObject({ status: "dispatched", razorpay_order_id: ORDER_A });
    expect(payment()).toMatchObject({ status: "captured", razorpay_order_id: ORDER_A });
    expect(createRefund).not.toHaveBeenCalled();
  });

  it("works from the order id alone when the webhook carries no tag", async () => {
    seed("awaiting_payment", ORDER_B);
    await handlePaymentSuccess(success(ORDER_A, 12.5, false));
    expect(job().status).toBe("dispatched");
  });

  it("M1: without order tags, reads the split vendor back from Cashfree, and retries (503) if it cannot", async () => {
    seed("awaiting_payment", ORDER_B);
    splitVendorOfOrder.mockResolvedValueOnce("shop_abc");
    await handlePaymentSuccess(success(ORDER_A, 12.5, false));
    expect(job()).toMatchObject({ status: "dispatched", split_vendor_id: "shop_abc" });

    seed("awaiting_payment", ORDER_B);
    splitVendorOfOrder.mockRejectedValueOnce(new Error("Cashfree down"));
    const res = await handlePaymentSuccess(success(ORDER_A, 12.5, false));
    expect(res.status).toBe(503);
    expect(job().status).toBe("awaiting_payment");
  });

  it("L2: ignores a job_id tag that disagrees with the job id embedded in the order id", () => {
    expect(jobIdFromOrder(ORDER_A, "00000000-0000-0000-0000-000000000000")).toBeNull();
    expect(jobIdFromOrder(ORDER_A, JOB)).toBe(JOB);
  });

  it("V-03: refunds a second payment when another order already paid the job", async () => {
    seed("dispatched", ORDER_B);
    const res = await handlePaymentSuccess(success(ORDER_A));
    expect(res.status).toBe(200);
    expect(createRefund).toHaveBeenCalledWith(ORDER_A, 1250, JOB);
    expect(job().razorpay_order_id).toBe(ORDER_B);
  });

  it("asks Cashfree to retry (503) when the duplicate refund fails, but accepts an already-created refund", async () => {
    seed("printed", ORDER_B);
    createRefund.mockRejectedValue(new Error("boom"));
    expect((await handlePaymentSuccess(success(ORDER_A))).status).toBe(503);
    fetchRefund.mockResolvedValue({ id: JOB, status: "processed" });
    expect((await handlePaymentSuccess(success(ORDER_A))).status).toBe(200);
  });

  it("V-04: refunds a payment that arrives for a cancelled job", async () => {
    seed("cancelled", ORDER_A);
    const res = await handlePaymentSuccess(success(ORDER_A));
    expect(res.status).toBe(200);
    expect(job().status).toBe("print_failed");
    expect(payment()).toMatchObject({ status: "captured" });
    expect(refundFailedJob).toHaveBeenCalledTimes(1);
  });

  it("refunds a payment that arrives after the order expired", async () => {
    seed("expired", ORDER_A);
    await handlePaymentSuccess(success(ORDER_A));
    expect(job().status).toBe("print_failed");
    expect(refundFailedJob).toHaveBeenCalledTimes(1);
  });

  it("is idempotent: a re-delivered webhook changes nothing and never refunds", async () => {
    seed("awaiting_payment", ORDER_A);
    await handlePaymentSuccess(success(ORDER_A));
    const res = await handlePaymentSuccess(success(ORDER_A));
    expect(res.status).toBe(200);
    expect(job().status).toBe("dispatched");
    expect(createRefund).not.toHaveBeenCalled();
    expect(refundFailedJob).not.toHaveBeenCalled();
  });

  it("does not touch jobs already marked print_failed (the failure path owns that refund)", async () => {
    seed("print_failed", ORDER_A);
    await handlePaymentSuccess(success(ORDER_A));
    expect(refundFailedJob).not.toHaveBeenCalled();
    expect(createRefund).not.toHaveBeenCalled();
  });

  it("rejects an amount that does not match the locked price and changes nothing", async () => {
    seed("awaiting_payment", ORDER_A);
    const res = await handlePaymentSuccess(success(ORDER_A, 1));
    expect(res.status).toBe(400);
    expect(job().status).toBe("awaiting_payment");
    expect(createRefund).not.toHaveBeenCalled();
  });

  it("returns 200 and does nothing for an order that belongs to no job", async () => {
    db.tables.print_jobs = [];
    db.tables.payments = [];
    const res = await handlePaymentSuccess({ ...success("random_order", 12.5, false) });
    expect(res.status).toBe(200);
    expect(createRefund).not.toHaveBeenCalled();
  });
});
