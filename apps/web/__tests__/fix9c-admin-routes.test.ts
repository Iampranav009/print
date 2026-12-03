import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { makeFakeSupabase, type Row } from "./fix9c-fakedb";

const h = vi.hoisted(() => ({
  user: null as null | { id: string; email: string },
  tables: {} as Record<string, Row[]>,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: h.user } }) } }),
}));
vi.mock("@/lib/supabase", () => ({ getSupabase: () => makeFakeSupabase(h.tables) }));

const SHOP = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const SHOP2 = "aaaaaaaa-bbbb-cccc-dddd-000000000002";
const day = 86_400_000;
const iso = (d: number) => new Date(Date.now() + d * day).toISOString();
const ctx = (shopId: string) => ({ params: Promise.resolve({ shopId }) });
const req = (method: string, body?: unknown, url = "http://localhost/x") =>
  new NextRequest(url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

beforeEach(() => {
  process.env.ADMIN_EMAILS = "admin@himmer.test";
  delete process.env.ADMIN_EMAIL;
  h.user = { id: "admin-1", email: "admin@himmer.test" };
  h.tables = {
    shops: [
      { id: SHOP, owner_id: "o1", name: "Copy Corner", contact_phone: "9876543210", contact_email: "c@x.in", created_at: iso(-30),
        plan: "none", trial_started_at: iso(-2), trial_ends_at: iso(5), plan_period_start: null, plan_period_end: null },
      { id: SHOP2, owner_id: "o2", name: "Xerox Hub", contact_phone: null, contact_email: null, created_at: iso(-60),
        plan: "pro", trial_started_at: null, trial_ends_at: null, plan_period_start: iso(-1), plan_period_end: iso(29) },
      { id: "aaaaaaaa-bbbb-cccc-dddd-000000000003", owner_id: "o3", name: "Idle", contact_phone: null, contact_email: null, created_at: iso(-5),
        plan: "none", trial_started_at: null, trial_ends_at: null, plan_period_start: null, plan_period_end: null },
      { id: "aaaaaaaa-bbbb-cccc-dddd-000000000004", owner_id: null, name: "Unclaimed", created_at: iso(-5),
        plan: "none", trial_started_at: null, trial_ends_at: null, plan_period_start: null, plan_period_end: null },
    ],
    vendor_profiles: [{ user_id: "o1", full_name: "Ravi", phone: "9000000001" }, { user_id: "o2", full_name: "Sita", phone: "9000000002" }],
    print_jobs: [],
    subscription_events: [],
  };
});

describe("auth gates (all three admin handlers)", () => {
  it("401 when signed out, 403 when not an admin", async () => {
    const list = await import("../app/api/admin/subscriptions/route");
    const patch = await import("../app/api/admin/subscriptions/[shopId]/route");
    const reminder = await import("../app/api/admin/subscriptions/[shopId]/reminder/route");
    for (const user of [null, { id: "u", email: "vendor@x.in" }]) {
      h.user = user;
      const expected = user ? 403 : 401;
      expect((await list.GET(req("GET") as never)).status).toBe(expected);
      expect((await patch.PATCH(req("PATCH", { action: "cancel_plan" }), ctx(SHOP))).status).toBe(expected);
      expect((await reminder.POST(req("POST", { channel: "sms" }), ctx(SHOP))).status).toBe(expected);
    }
    expect(h.tables.subscription_events).toHaveLength(0);
  });
});

describe("GET /api/admin/subscriptions", () => {
  it("lists claimed shops with contact info and a summary of ALL shops", async () => {
    const { GET } = await import("../app/api/admin/subscriptions/route");
    const res = await GET(req("GET", undefined, "http://localhost/api/admin/subscriptions") as never);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.subscriptions).toHaveLength(3);
    expect(body.summary).toEqual({ paid: 1, trial: 1, expired: 0, not_started: 1 });
    const copy = body.subscriptions.find((s: Row) => s.shop_id === SHOP);
    expect(copy).toMatchObject({ shop_name: "Copy Corner", owner_name: "Ravi", phone: "9876543210", email: "c@x.in", state: "trial", trial_days_left: 5 });
    const hub = body.subscriptions.find((s: Row) => s.shop_id === SHOP2);
    expect(hub).toMatchObject({ phone: "9000000002", state: "paid", plan: "pro", usage: { used: 0, quota: null } });
  });

  it("filters by state but keeps the full summary; rejects an unknown state", async () => {
    const { GET } = await import("../app/api/admin/subscriptions/route");
    const res = await GET(req("GET", undefined, "http://localhost/api/admin/subscriptions?state=paid") as never);
    const body = await res.json();
    expect(body.subscriptions.map((s: Row) => s.shop_id)).toEqual([SHOP2]);
    expect(body.summary.trial).toBe(1);
    expect((await GET(req("GET", undefined, "http://localhost/api/admin/subscriptions?state=weird") as never)).status).toBe(400);
  });
});

describe("PATCH /api/admin/subscriptions/[shopId]", () => {
  let PATCH: typeof import("../app/api/admin/subscriptions/[shopId]/route").PATCH;
  beforeEach(async () => {
    ({ PATCH } = await import("../app/api/admin/subscriptions/[shopId]/route"));
  });
  const shopRow = () => h.tables.shops.find((s) => s.id === SHOP)!;

  it("400 for a bad uuid, bad JSON, or invalid action; 404 for an unknown or unclaimed shop", async () => {
    expect((await PATCH(req("PATCH", { action: "cancel_plan" }), ctx("not-a-uuid"))).status).toBe(400);
    expect((await PATCH(new NextRequest("http://localhost/x", { method: "PATCH", body: "{" }), ctx(SHOP))).status).toBe(400);
    expect((await PATCH(req("PATCH", { action: "extend_trial", days: 0 }), ctx(SHOP))).status).toBe(400);
    expect((await PATCH(req("PATCH", { action: "nope" }), ctx(SHOP))).status).toBe(400);
    expect((await PATCH(req("PATCH", { action: "start_trial" }), ctx("aaaaaaaa-bbbb-cccc-dddd-ffffffffffff"))).status).toBe(404);
    expect((await PATCH(req("PATCH", { action: "start_trial" }), ctx("aaaaaaaa-bbbb-cccc-dddd-000000000004"))).status).toBe(404);
    expect(h.tables.subscription_events).toHaveLength(0);
  });

  it("extend_trial moves the end out and logs the admin as actor", async () => {
    const before = Date.parse(shopRow().trial_ends_at);
    const res = await PATCH(req("PATCH", { action: "extend_trial", days: 3 }), ctx(SHOP));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(Date.parse(shopRow().trial_ends_at)).toBe(before + 3 * day);
    expect(body.subscription).toMatchObject({ shop_id: SHOP, state: "trial", trial_days_left: 8 });
    expect(h.tables.subscription_events[0]).toMatchObject({ shop_id: SHOP, kind: "trial_changed", actor: "admin-1" });
  });

  it("reduce_trial never goes below now: a huge reduction ends the trial immediately", async () => {
    const before = Date.now();
    const res = await PATCH(req("PATCH", { action: "reduce_trial", days: 365 }), ctx(SHOP));
    expect(res.status).toBe(200);
    expect(Date.parse(shopRow().trial_ends_at)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(shopRow().trial_ends_at)).toBeLessThanOrEqual(Date.now() + 1000);
    expect((await res.json()).subscription.state).toBe("expired");
  });

  it("reduce_trial on a shop without an active trial is a 400", async () => {
    expect((await PATCH(req("PATCH", { action: "reduce_trial", days: 1 }), ctx(SHOP2))).status).toBe(400);
  });

  it("set_trial_end: future date works, past date rejected", async () => {
    const target = iso(20);
    expect((await PATCH(req("PATCH", { action: "set_trial_end", endsAt: target }), ctx(SHOP))).status).toBe(200);
    expect(shopRow().trial_ends_at).toBe(new Date(target).toISOString());
    expect((await PATCH(req("PATCH", { action: "set_trial_end", endsAt: iso(-1) }), ctx(SHOP))).status).toBe(400);
  });

  it("start_trial resets to 7 days; set_plan and cancel_plan change the plan", async () => {
    let res = await PATCH(req("PATCH", { action: "start_trial" }), ctx(SHOP));
    expect((await res.json()).subscription.trial_days_left).toBe(7);
    res = await PATCH(req("PATCH", { action: "set_plan", plan: "plus", days: 30 }), ctx(SHOP));
    expect((await res.json()).subscription).toMatchObject({ state: "paid", plan: "plus", days_to_renewal: 30, usage: { used: 0, quota: 2000 } });
    expect(shopRow().plan).toBe("plus");
    res = await PATCH(req("PATCH", { action: "cancel_plan" }), ctx(SHOP));
    // trial is still running (restarted above), so the shop falls back to trial, not expired
    expect((await res.json()).subscription.state).toBe("trial");
    expect(h.tables.subscription_events.map((e) => e.kind)).toEqual(["trial_started", "plan_set", "plan_set"]);
  });
});

describe("POST /api/admin/subscriptions/[shopId]/reminder", () => {
  let POST: typeof import("../app/api/admin/subscriptions/[shopId]/reminder/route").POST;
  beforeEach(async () => {
    ({ POST } = await import("../app/api/admin/subscriptions/[shopId]/reminder/route"));
  });

  it("validates channel, message and shop; sends nothing", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    expect((await POST(req("POST", { channel: "pigeon" }), ctx(SHOP))).status).toBe(400);
    expect((await POST(req("POST", { channel: "sms", message: 5 }), ctx(SHOP))).status).toBe(400);
    expect((await POST(req("POST", { channel: "sms", message: "x".repeat(1001) }), ctx(SHOP))).status).toBe(400);
    expect((await POST(req("POST", { channel: "sms" }), ctx("bad"))).status).toBe(400);
    expect((await POST(req("POST", { channel: "sms" }), ctx("aaaaaaaa-bbbb-cccc-dddd-ffffffffffff"))).status).toBe(404);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("returns the generated text and links, and records reminder_prepared", async () => {
    const res = await POST(req("POST", { channel: "whatsapp" }), ctx(SHOP));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.channel).toBe("whatsapp");
    expect(body.message).toContain("Copy Corner");
    expect(body.message).toContain("5 days");
    expect(body.message).toContain("/vendor/plans");
    expect(body.links.whatsapp).toBe(`https://wa.me/919876543210?text=${encodeURIComponent(body.message)}`);
    expect(body.links.email).toMatch(/^mailto:c@x\.in\?subject=/);
    expect(body.links.sms).toBe(`sms:+919876543210?body=${encodeURIComponent(body.message)}`);
    expect(h.tables.subscription_events[0]).toMatchObject({ kind: "reminder_prepared", actor: "admin-1", details: { channel: "whatsapp", state: "trial" } });
  });

  it("uses a custom message verbatim and null links when contacts are missing", async () => {
    h.tables.shops[2].contact_phone = null;
    const res = await POST(req("POST", { channel: "email", message: "  Pay up please  " }), ctx("aaaaaaaa-bbbb-cccc-dddd-000000000003"));
    const body = await res.json();
    expect(body.message).toBe("Pay up please");
    expect(body.links).toEqual({ whatsapp: null, email: null, sms: null });
  });
});
