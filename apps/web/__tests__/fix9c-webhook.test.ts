import { describe, it, expect, vi, beforeEach } from "vitest";
import crypto from "crypto";
import { NextRequest } from "next/server";
import { makeFakeSupabase, type Row } from "./fix9c-fakedb";

const h = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  failures: new Set<string>(),
  handlePaymentSuccess: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({ getSupabase: () => makeFakeSupabase(h.tables, { failures: h.failures }) }));
vi.mock("@/lib/payment-success", () => ({ handlePaymentSuccess: h.handlePaymentSuccess }));
vi.mock("@/lib/kiosk-broadcast", () => ({ broadcastToKiosk: vi.fn() }));

const SECRET = "test_secret";
const SHOP = "11111111-2222-3333-4444-555555555555";
const day = 86_400_000;
const iso = (d: number) => new Date(Date.now() + d * day).toISOString();

async function deliver(type: string, data: object) {
  const { POST } = await import("../app/api/webhooks/cashfree/route");
  const raw = JSON.stringify({ type, data });
  const ts = String(Date.now());
  const sig = crypto.createHmac("sha256", SECRET).update(ts + raw).digest("base64");
  const res = await POST(
    new NextRequest("http://localhost/api/webhooks/cashfree", {
      method: "POST",
      headers: { "x-webhook-signature": sig, "x-webhook-timestamp": ts },
      body: raw,
    })
  );
  return { status: res.status, body: await res.json() };
}

const success = (orderId: string, amount: unknown, currency: unknown = "INR", tag?: string) => ({
  order: { order_id: orderId, order_tags: tag ? { subscription_order_id: tag } : null },
  payment: { cf_payment_id: 99, payment_status: "SUCCESS", payment_amount: amount, payment_currency: currency },
});

function seed(shop: Row = {}, order: Row = {}) {
  h.tables.shops = [{ id: SHOP, plan: "none", plan_period_start: null, plan_period_end: null, ...shop }];
  h.tables.subscription_orders = [
    { id: "99999999-8888-7777-6666-555555555555", shop_id: SHOP, plan: "plus", amount_paise: 29900, period_days: 30, cf_order_id: "sub_x_1", status: "pending", paid_at: null, ...order },
  ];
}

beforeEach(() => {
  process.env.CASHFREE_SECRET_KEY = SECRET;
  h.tables = { shops: [], subscription_orders: [], subscription_events: [], print_jobs: [], payments: [] };
  h.failures.clear();
  h.handlePaymentSuccess.mockReset();
  h.handlePaymentSuccess.mockResolvedValue({ status: 200, body: { ok: true } });
  seed();
});

describe("webhook sub_ branch: PAYMENT_SUCCESS", () => {
  it("activates the plan from now, marks the order paid and logs plan_paid; never calls the print-job handler", async () => {
    const r = await deliver("PAYMENT_SUCCESS_WEBHOOK", success("sub_x_1", 299));
    expect(r.status).toBe(200);
    expect(h.handlePaymentSuccess).not.toHaveBeenCalled();
    expect(h.tables.subscription_orders[0]).toMatchObject({ status: "paid" });
    expect(h.tables.subscription_orders[0].paid_at).toBeTruthy();
    const shop = h.tables.shops[0];
    expect(shop.plan).toBe("plus");
    expect(Math.round((Date.parse(shop.plan_period_end) - Date.parse(shop.plan_period_start)) / day)).toBe(30);
    expect(Math.abs(Date.parse(shop.plan_period_start) - Date.now())).toBeLessThan(5000);
    expect(h.tables.subscription_events).toHaveLength(1);
    expect(h.tables.subscription_events[0]).toMatchObject({ kind: "plan_paid", shop_id: SHOP, actor: null });
  });

  it("rejects an amount mismatch (400) and activates nothing", async () => {
    for (const amount of [298, 300, 299.5, 0, "abc"]) {
      const r = await deliver("PAYMENT_SUCCESS_WEBHOOK", success("sub_x_1", amount));
      expect(r.status).toBe(400);
    }
    expect(h.tables.subscription_orders[0].status).toBe("pending");
    expect(h.tables.shops[0].plan).toBe("none");
    expect(h.tables.subscription_events).toHaveLength(0);
  });

  it("rejects a non-INR or missing currency", async () => {
    expect((await deliver("PAYMENT_SUCCESS_WEBHOOK", success("sub_x_1", 299, "USD"))).status).toBe(400);
    expect((await deliver("PAYMENT_SUCCESS_WEBHOOK", success("sub_x_1", 299, null))).status).toBe(400);
    expect(h.tables.shops[0].plan).toBe("none");
  });

  it("duplicate delivery is a no-op (period not extended twice, one event)", async () => {
    await deliver("PAYMENT_SUCCESS_WEBHOOK", success("sub_x_1", 299));
    const endAfterFirst = h.tables.shops[0].plan_period_end;
    const r = await deliver("PAYMENT_SUCCESS_WEBHOOK", success("sub_x_1", 299));
    expect(r.status).toBe(200);
    expect(r.body.duplicate).toBe(true);
    expect(h.tables.shops[0].plan_period_end).toBe(endAfterFirst);
    expect(h.tables.subscription_events).toHaveLength(1);
  });

  it("same-plan renewal extends from the current period end", async () => {
    const end = iso(10);
    seed({ plan: "plus", plan_period_start: iso(-20), plan_period_end: end });
    await deliver("PAYMENT_SUCCESS_WEBHOOK", success("sub_x_1", 299));
    const shop = h.tables.shops[0];
    expect(Date.parse(shop.plan_period_end)).toBe(Date.parse(end) + 30 * day);
    expect(shop.plan_period_start).toBe(new Date(end).toISOString());
    expect(h.tables.subscription_events[0].details).toMatchObject({ renewal: true });
  });

  it("an expired same plan starts now (no extension from a past end)", async () => {
    seed({ plan: "plus", plan_period_start: iso(-40), plan_period_end: iso(-10) });
    await deliver("PAYMENT_SUCCESS_WEBHOOK", success("sub_x_1", 299));
    const shop = h.tables.shops[0];
    expect(Math.abs(Date.parse(shop.plan_period_end) - (Date.now() + 30 * day))).toBeLessThan(5000);
  });

  it("a different plan (upgrade) starts now instead of extending", async () => {
    seed({ plan: "plus", plan_period_start: iso(-5), plan_period_end: iso(25) }, { plan: "pro", amount_paise: 59900 });
    await deliver("PAYMENT_SUCCESS_WEBHOOK", success("sub_x_1", 599));
    const shop = h.tables.shops[0];
    expect(shop.plan).toBe("pro");
    expect(Math.abs(Date.parse(shop.plan_period_end) - (Date.now() + 30 * day))).toBeLessThan(5000);
    expect(h.tables.subscription_events[0].details).toMatchObject({ renewal: false, plan: "pro" });
  });

  it("finds the order by tag when cf_order_id was never saved", async () => {
    seed({}, { cf_order_id: null });
    const r = await deliver("PAYMENT_SUCCESS_WEBHOOK", success("sub_x_9", 299, "INR", "99999999-8888-7777-6666-555555555555"));
    expect(r.status).toBe(200);
    expect(h.tables.shops[0].plan).toBe("plus");
  });

  it("acknowledges (200, ignored) an unknown sub_ order without touching shops or print jobs", async () => {
    const r = await deliver("PAYMENT_SUCCESS_WEBHOOK", success("sub_unknown", 299));
    expect(r).toMatchObject({ status: 200, body: { ignored: true } });
    expect(h.handlePaymentSuccess).not.toHaveBeenCalled();
    expect(h.tables.shops[0].plan).toBe("none");
  });

  it("releases the claim and returns 500 when the shop update fails, so a retry can activate", async () => {
    h.failures.add("shops:update");
    const r = await deliver("PAYMENT_SUCCESS_WEBHOOK", success("sub_x_1", 299));
    expect(r.status).toBe(500);
    expect(h.tables.subscription_orders[0].status).toBe("pending");
    h.failures.clear();
    expect((await deliver("PAYMENT_SUCCESS_WEBHOOK", success("sub_x_1", 299))).status).toBe(200);
    expect(h.tables.shops[0].plan).toBe("plus");
  });

  it("a late success after a failed attempt on the same order still activates", async () => {
    await deliver("PAYMENT_FAILED_WEBHOOK", success("sub_x_1", 299));
    expect(h.tables.subscription_orders[0].status).toBe("failed");
    await deliver("PAYMENT_SUCCESS_WEBHOOK", success("sub_x_1", 299));
    expect(h.tables.subscription_orders[0].status).toBe("paid");
    expect(h.tables.shops[0].plan).toBe("plus");
  });
});

describe("webhook sub_ branch: PAYMENT_FAILED", () => {
  it("marks a pending order failed and leaves the shop alone", async () => {
    const r = await deliver("PAYMENT_FAILED_WEBHOOK", { order: { order_id: "sub_x_1" } });
    expect(r.status).toBe(200);
    expect(h.tables.subscription_orders[0].status).toBe("failed");
    expect(h.tables.shops[0].plan).toBe("none");
  });

  it("never downgrades an already paid order", async () => {
    seed({}, { status: "paid" });
    await deliver("PAYMENT_FAILED_WEBHOOK", { order: { order_id: "sub_x_1" } });
    expect(h.tables.subscription_orders[0].status).toBe("paid");
  });
});

describe("print-job orders are untouched", () => {
  it("job_ success still goes to handlePaymentSuccess and never to subscription tables", async () => {
    const data = success("job_abc_1", 10);
    const r = await deliver("PAYMENT_SUCCESS_WEBHOOK", data);
    expect(r.status).toBe(200);
    expect(h.handlePaymentSuccess).toHaveBeenCalledTimes(1);
    expect(h.tables.subscription_orders[0].status).toBe("pending");
    expect(h.tables.subscription_events).toHaveLength(0);
  });

  it("bad signature is still rejected before anything runs", async () => {
    const { POST } = await import("../app/api/webhooks/cashfree/route");
    const res = await POST(
      new NextRequest("http://localhost/api/webhooks/cashfree", {
        method: "POST",
        headers: { "x-webhook-signature": "AAAA", "x-webhook-timestamp": "123" },
        body: JSON.stringify({ type: "PAYMENT_SUCCESS_WEBHOOK", data: success("sub_x_1", 299) }),
      })
    );
    expect(res.status).toBe(401);
    expect(h.tables.shops[0].plan).toBe("none");
  });
});
