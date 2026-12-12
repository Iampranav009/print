import { describe, it, expect, vi, beforeEach } from "vitest";

const { createRefund, fetchRefund, updates } = vi.hoisted(() => ({
  createRefund: vi.fn(),
  fetchRefund: vi.fn(),
  updates: [] as Array<{ table: string; values: Record<string, unknown> }>,
}));

vi.mock("@/lib/cashfree", () => ({
  createRefund,
  fetchRefund,
  refundIdForOrder: (orderId: string) => `rf_${orderId}`,
}));
vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.maybeSingle = async () => ({ data: { razorpay_payment_id: "pay_1" }, error: null });
      chain.update = (values: Record<string, unknown>) => {
        updates.push({ table, values });
        return { eq: () => ({ eq: async () => ({ error: null }), then: (r: (v: unknown) => void) => r({ error: null }) }) };
      };
      return chain;
    },
  }),
}));

import { refundFailedJob } from "@/lib/refunds";

const job = { id: "job-1", razorpay_order_id: "job_abc_x", price_paise: 800 };

describe("refundFailedJob", () => {
  beforeEach(() => {
    createRefund.mockReset();
    fetchRefund.mockReset();
    updates.length = 0;
  });

  it("retries once on a temporary Cashfree error", async () => {
    createRefund
      .mockRejectedValueOnce(new Error("Cashfree POST /orders/x/refunds failed (503): busy"))
      .mockResolvedValueOnce({ id: "job-1", status: "pending" });
    fetchRefund.mockResolvedValue(null);
    expect(await refundFailedJob(job)).toBe("pending");
    expect(createRefund).toHaveBeenCalledTimes(2);
    expect(updates.some((u) => u.table === "payments" && u.values.refund_status === "pending")).toBe(true);
  });

  it("adopts a refund Cashfree already has instead of marking it failed", async () => {
    createRefund.mockRejectedValue(new Error("Cashfree POST /orders/x/refunds failed (409): refund id already exists"));
    fetchRefund.mockResolvedValue({ id: "job-1", status: "pending" });
    expect(await refundFailedJob(job)).toBe("pending");
    expect(createRefund).toHaveBeenCalledTimes(1);
    expect(updates.some((u) => u.values.refund_status === "failed")).toBe(false);
  });

  it("marks the refund failed (for the safety net to retry) when Cashfree keeps refusing", async () => {
    createRefund.mockRejectedValue(new Error("Cashfree POST /orders/x/refunds failed (400): not allowed"));
    fetchRefund.mockResolvedValue(null);
    expect(await refundFailedJob(job)).toBeNull();
    expect(createRefund).toHaveBeenCalledTimes(1);
    expect(updates.some((u) => u.values.refund_status === "failed")).toBe(true);
  });

  it("does nothing for cash jobs", async () => {
    expect(await refundFailedJob({ ...job, razorpay_order_id: null })).toBeNull();
    expect(createRefund).not.toHaveBeenCalled();
  });
});
