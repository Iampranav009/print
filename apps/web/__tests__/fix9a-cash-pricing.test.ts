import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const broadcast = vi.hoisted(() => vi.fn());
const getUser = vi.hoisted(() => vi.fn());
const state = vi.hoisted(() => ({
  calls: [] as Array<{ table: string; op: string; args: unknown[] }>,
  results: {} as Record<string, { data: unknown; error: unknown }>,
}));

// Every builder method returns the chain; awaiting / maybeSingle resolve the result configured as "<table>.<firstWriteOrRead>".
function supabaseMock() {
  return {
    from(table: string) {
      let op = "select";
      const chain: Record<string, unknown> = {};
      const result = () => state.results[`${table}.${op}`] ?? { data: null, error: null };
      for (const m of ["select", "eq", "in", "order", "limit"]) chain[m] = () => chain;
      chain.update = (...args: unknown[]) => { op = "update"; state.calls.push({ table, op, args }); return chain; };
      chain.maybeSingle = () => Promise.resolve(result());
      chain.then = (resolve: (v: unknown) => void) => resolve(result());
      return chain;
    },
  };
}

vi.mock("@/lib/supabase", () => ({ getSupabase: () => supabaseMock() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: () => getUser() } }),
}));
vi.mock("@/lib/agent-auth", () => ({
  resolveAgentToken: async () => ({ shopId: "shop-1", agentId: "agent-1" }),
}));
vi.mock("@/lib/kiosk-broadcast", () => ({ broadcastToKiosk: broadcast }));

import { POST as cashPost } from "../app/api/agent/cash-jobs/route";
import { PUT as pricingPut } from "../app/api/vendor/pricing/route";

const JOB_ID = "11111111-1111-4111-8111-111111111111";
const req = (body: unknown) =>
  new NextRequest("http://localhost/api/x", {
    method: "POST",
    headers: { authorization: "Bearer t", "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("V-06: /api/agent/cash-jobs POST", () => {
  beforeEach(() => {
    broadcast.mockReset();
    state.calls = [];
    state.results = {
      "print_jobs.update": {
        data: { id: JOB_ID, status: "dispatched", shop_id: "shop-1", price_paise: 500, display_name: "notes.pdf" },
        error: null,
      },
      "payments.update": { data: null, error: null },
    };
  });

  it("broadcasts payment:success when cash is received", async () => {
    const res = await cashPost(req({ jobId: JOB_ID, decision: "received" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, status: "dispatched", paymentRecorded: true });
    expect(broadcast).toHaveBeenCalledWith("shop-1", expect.objectContaining({ type: "payment:success", jobId: JOB_ID, amountPaise: 500 }));
  });

  it("does not broadcast success when the cash was not received", async () => {
    state.results["print_jobs.update"] = { data: { id: JOB_ID, status: "payment_failed", shop_id: "shop-1", price_paise: 500 }, error: null };
    const res = await cashPost(req({ jobId: JOB_ID, decision: "not_received" }));
    expect(res.status).toBe(200);
    expect(broadcast).not.toHaveBeenCalled();
  });

  it("reports a failed payments update instead of ignoring it", async () => {
    state.results["payments.update"] = { data: null, error: { message: "db down" } };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await cashPost(req({ jobId: JOB_ID, decision: "received" }));
    expect(await res.json()).toMatchObject({ ok: true, paymentRecorded: false });
    expect(spy).toHaveBeenCalledWith("[cash-jobs] payments update failed", expect.anything());
    spy.mockRestore();
  });

  it("returns 409 when the request is no longer pending", async () => {
    state.results["print_jobs.update"] = { data: null, error: null };
    const res = await cashPost(req({ jobId: JOB_ID, decision: "received" }));
    expect(res.status).toBe(409);
    expect(broadcast).not.toHaveBeenCalled();
  });
});

describe("V-09: /api/vendor/pricing PUT minimums", () => {
  beforeEach(() => {
    state.calls = [];
    getUser.mockResolvedValue({ data: { user: { id: "owner-1" } } });
    state.results = {
      "shops.select": { data: { id: "shop-1" }, error: null },
      "pricing.update": { data: { shop_id: "shop-1" }, error: null },
    };
  });
  const put = (body: unknown) => pricingPut(new NextRequest("http://localhost/api/vendor/pricing", { method: "PUT", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));

  it.each([
    [{ bw_page_paise: 0 }],
    [{ bw_page_paise: 49 }],
    [{ color_page_paise: 10 }],
    [{ min_charge_paise: 0 }],
    [{ min_charge_paise: 99 }],
  ])("rejects %j", async (body) => {
    expect((await put(body)).status).toBe(400);
    expect(state.calls.filter((c) => c.table === "pricing")).toHaveLength(0);
  });

  it("accepts the boundary values", async () => {
    const res = await put({ bw_page_paise: 50, color_page_paise: 50, min_charge_paise: 100 });
    expect(res.status).toBe(200);
    expect(state.calls.find((c) => c.table === "pricing")?.args[0]).toEqual({ bw_page_paise: 50, color_page_paise: 50, min_charge_paise: 100 });
  });
});
