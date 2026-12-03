import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { makeFakeSupabase, type Row } from "./fix9c-fakedb";

const h = vi.hoisted(() => ({
  user: null as null | { id: string; email: string },
  tables: {} as Record<string, Row[]>,
  failures: new Set<string>(),
  production: false,
  createSubscriptionOrder: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: h.user } }) } }),
}));
vi.mock("@/lib/supabase", () => ({ getSupabase: () => makeFakeSupabase(h.tables, { failures: h.failures }) }));
vi.mock("@/lib/cashfree", () => ({
  createSubscriptionOrder: h.createSubscriptionOrder,
  isCashfreeProduction: () => h.production,
}));

const day = 86_400_000;
const iso = (d: number) => new Date(Date.now() + d * day).toISOString();
const post = (url: string, body?: unknown) =>
  new NextRequest(`http://localhost${url}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

function seedShop(o: Row = {}) {
  h.tables.shops = [
    {
      id: "11111111-2222-3333-4444-555555555555",
      owner_id: "owner-1",
      name: "Copy Corner",
      virtual_mode: false,
      contact_email: "shop@x.in",
      contact_phone: "9876543210",
      plan: "none",
      trial_started_at: null,
      trial_ends_at: null,
      plan_period_start: null,
      plan_period_end: null,
      ...o,
    },
  ];
}

beforeEach(() => {
  h.user = { id: "owner-1", email: "owner@x.in" };
  h.tables = { shops: [], subscription_orders: [], subscription_events: [], print_jobs: [] };
  h.failures.clear();
  h.production = false;
  h.createSubscriptionOrder.mockReset();
  delete process.env.SUBSCRIPTION_ENFORCEMENT;
  seedShop();
});

describe("GET /api/vendor/subscription", () => {
  it("401 without a session, 404 without a shop", async () => {
    const { GET } = await import("../app/api/vendor/subscription/route");
    h.user = null;
    expect((await GET()).status).toBe(401);
    h.user = { id: "someone-else", email: "x@y.z" };
    expect((await GET()).status).toBe(404);
  });

  it("returns the summary with usage for a paid Plus shop", async () => {
    seedShop({ plan: "plus", plan_period_start: iso(-2), plan_period_end: iso(28) });
    h.tables.print_jobs = [
      { shop_id: "11111111-2222-3333-4444-555555555555", status: "printed", created_at: iso(-1) },
      { shop_id: "11111111-2222-3333-4444-555555555555", status: "payment_failed", created_at: iso(-1) },
      { shop_id: "11111111-2222-3333-4444-555555555555", status: "printed", created_at: iso(-5) },
    ];
    const { GET } = await import("../app/api/vendor/subscription/route");
    const res = await GET();
    const { subscription } = await res.json();
    expect(res.status).toBe(200);
    expect(subscription).toMatchObject({ state: "paid", plan: "plus", usage: { used: 1, quota: 2000 }, can_start_trial: false, enforcement: false });
    expect(subscription.days_to_renewal).toBe(28);
  });
});

describe("POST /api/vendor/subscription/start-trial", () => {
  it("401 when signed out", async () => {
    h.user = null;
    const { POST } = await import("../app/api/vendor/subscription/start-trial/route");
    expect((await POST()).status).toBe(401);
  });

  it("starts a 7-day trial once, then 409 (idempotent guard)", async () => {
    const { POST } = await import("../app/api/vendor/subscription/start-trial/route");
    const first = await POST();
    expect(first.status).toBe(200);
    const { subscription } = await first.json();
    expect(subscription).toMatchObject({ state: "trial", trial_days_left: 7, can_start_trial: false });
    expect(h.tables.subscription_events).toHaveLength(1);
    expect(h.tables.subscription_events[0]).toMatchObject({ kind: "trial_started", actor: "owner-1" });

    const endsBefore = h.tables.shops[0].trial_ends_at;
    const second = await POST();
    expect(second.status).toBe(409);
    expect(h.tables.shops[0].trial_ends_at).toBe(endsBefore);
    expect(h.tables.subscription_events).toHaveLength(1);
  });

  it("409 when a plan is already active or a trial already ended", async () => {
    const { POST } = await import("../app/api/vendor/subscription/start-trial/route");
    seedShop({ plan: "pro", plan_period_start: iso(-1), plan_period_end: iso(29) });
    expect((await POST()).status).toBe(409);
    seedShop({ trial_started_at: iso(-20), trial_ends_at: iso(-13) });
    expect((await POST()).status).toBe(409);
  });
});

describe("POST /api/vendor/subscription/checkout", () => {
  beforeEach(() => {
    h.createSubscriptionOrder.mockResolvedValue({ orderId: "sub_abc_xyz", paymentSessionId: "sess_1" });
  });

  it("401 when signed out", async () => {
    h.user = null;
    const { POST } = await import("../app/api/vendor/subscription/checkout/route");
    expect((await POST(post("/x", { plan: "plus" }))).status).toBe(401);
  });

  it("400 for an invalid plan or body; nothing is created", async () => {
    const { POST } = await import("../app/api/vendor/subscription/checkout/route");
    for (const plan of ["gold", "none", 5, undefined]) {
      expect((await POST(post("/x", { plan }))).status).toBe(400);
    }
    const bad = new NextRequest("http://localhost/x", { method: "POST", body: "not json" });
    expect((await POST(bad)).status).toBe(400);
    expect(h.tables.subscription_orders).toHaveLength(0);
    expect(h.createSubscriptionOrder).not.toHaveBeenCalled();
  });

  it("creates a pending order at the server-side price and ignores any client amount", async () => {
    const { POST } = await import("../app/api/vendor/subscription/checkout/route");
    const res = await POST(post("/x", { plan: "pro", amount: 1, shop_id: "other" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ orderId: "sub_abc_xyz", paymentSessionId: "sess_1", cashfreeMode: "sandbox", amount: 59900 });
    const row = h.tables.subscription_orders[0];
    expect(row).toMatchObject({ shop_id: "11111111-2222-3333-4444-555555555555", plan: "pro", amount_paise: 59900, status: "pending", cf_order_id: "sub_abc_xyz" });
    expect(h.createSubscriptionOrder).toHaveBeenCalledWith("11111111-2222-3333-4444-555555555555", row.id, 59900, expect.any(Object));
  });

  it("403 for a virtual-mode shop on production Cashfree, allowed on sandbox", async () => {
    const { POST } = await import("../app/api/vendor/subscription/checkout/route");
    seedShop({ virtual_mode: true });
    h.production = true;
    expect((await POST(post("/x", { plan: "plus" }))).status).toBe(403);
    expect(h.tables.subscription_orders).toHaveLength(0);
    h.production = false;
    expect((await POST(post("/x", { plan: "plus" }))).status).toBe(200);
  });

  it("marks the order failed and returns 502 when Cashfree errors", async () => {
    h.createSubscriptionOrder.mockRejectedValue(new Error("cashfree down"));
    const { POST } = await import("../app/api/vendor/subscription/checkout/route");
    const res = await POST(post("/x", { plan: "plus" }));
    expect(res.status).toBe(502);
    expect(h.tables.subscription_orders[0].status).toBe("failed");
  });
});
