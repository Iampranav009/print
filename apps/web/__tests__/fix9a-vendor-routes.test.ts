import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { validatePayoutDetails } from "../lib/payout-details";

const getUser = vi.hoisted(() => vi.fn());
const printerData = vi.hoisted(() => vi.fn());
const state = vi.hoisted(() => ({
  calls: [] as Array<{ table: string; op: string; args: unknown[] }>,
  results: {} as Record<string, { data: unknown; error: unknown }>,
}));

function supabaseMock() {
  return {
    from(table: string) {
      let op = "select";
      const chain: Record<string, unknown> = {};
      const result = () => state.results[`${table}.${op}`] ?? { data: null, error: null };
      for (const m of ["select", "eq", "order", "limit", "gte", "lte"]) chain[m] = () => chain;
      chain.in = (...args: unknown[]) => { state.calls.push({ table, op: "in", args }); return chain; };
      chain.update = (...args: unknown[]) => { op = "update"; state.calls.push({ table, op, args }); return chain; };
      chain.insert = (...args: unknown[]) => { op = "insert"; state.calls.push({ table, op, args }); return chain; };
      chain.single = () => Promise.resolve(result());
      chain.maybeSingle = () => Promise.resolve(result());
      chain.then = (resolve: (v: unknown) => void) => resolve(result());
      return chain;
    },
  };
}

vi.mock("@/lib/supabase", () => ({ getSupabase: () => supabaseMock() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: () => getUser() } }) }));
vi.mock("@/lib/vendor-server", () => ({
  getVendorShopId: async () => "shop-1",
  getVendorPrinterData: (...a: unknown[]) => printerData(...a),
}));

import { PUT as printerPut } from "../app/api/vendor/printer/route";
import { POST as verifyPost } from "../app/api/vendor/printer/verify/route";
import { GET as analyticsGet } from "../app/api/vendor/analytics/route";

const put = (body: unknown) =>
  printerPut(new NextRequest("http://localhost/api/vendor/printer", { method: "PUT", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));

beforeEach(() => {
  state.calls = [];
  getUser.mockResolvedValue({ data: { user: { id: "owner-1", email: "o@example.com" } } });
  state.results = {
    "shops.select": { data: { id: "shop-1", discovered_printers: [{ name: "HP" }, { name: "Canon" }] }, error: null },
    "printers.select": { data: { id: "printer-1" }, error: null },
    "printers.update": { data: { id: "printer-1" }, error: null },
  };
});

describe("V-16: /api/vendor/printer PUT validation", () => {
  it("accepts connection_type together with routing names (checked after normalisation)", async () => {
    const res = await put({ connection_type: "usb", bw_os_printer_name: "HP", color_os_printer_name: "Canon" });
    expect(res.status).toBe(200);
  });

  it("rejects a single printer name that is not in the discovered list", async () => {
    const res = await put({ connection_type: "usb", os_printer_name: "Ghost printer" });
    expect(res.status).toBe(400);
    expect(state.calls.filter((c) => c.table === "printers")).toHaveLength(0);
  });

  it("allows manual entry while no printers have been discovered yet", async () => {
    state.results["shops.select"] = { data: { id: "shop-1", discovered_printers: [] }, error: null };
    expect((await put({ connection_type: "usb", os_printer_name: "Typed by hand" })).status).toBe(200);
  });

  it("still requires a printer name with a connection type", async () => {
    expect((await put({ connection_type: "usb" })).status).toBe(400);
  });

  it.each([[{ port: 70000 }], [{ port: 1.5 }], [{ sound_enabled: "yes" }], [{ sound_language: 5 }]])("rejects invalid %j", async (body) => {
    expect((await put(body)).status).toBe(400);
  });
});

describe("V-14: /api/vendor/printer/verify uses the shared readiness check", () => {
  beforeEach(() => {
    state.results["shops.select"] = { data: { id: "shop-1", virtual_mode: false }, error: null };
    state.results["printers.select"] = { data: { id: "printer-1", mode: "real", connection_type: "usb", os_printer_name: "HP", online: true }, error: null };
  });

  it("reports not ready when the shared helper says offline even though printers.online is true", async () => {
    printerData.mockResolvedValue({ status: { online: false }, printer: { status: "paper_jam" }, agent: { last_heartbeat: null } });
    const body = await (await verifyPost()).json();
    expect(body.ok).toBe(false);
    expect(body.message).toMatch(/jam|paper/i);
  });

  it("reports ok when the shared helper says online", async () => {
    printerData.mockResolvedValue({ status: { online: true }, printer: { status: "online" }, agent: { last_heartbeat: "now" } });
    expect((await (await verifyPost()).json()).ok).toBe(true);
  });
});

describe("V-11: /api/vendor/analytics excludes test-mode jobs in real mode", () => {
  const get = () => analyticsGet(new NextRequest("http://localhost/api/vendor/analytics?period=day"));
  const virtualFilters = () => state.calls.filter((c) => c.table === "print_jobs" && c.op === "in" && c.args[0] === "is_virtual").map((c) => c.args[1]);

  it("filters is_virtual=false for real shops", async () => {
    state.results["shops.select"] = { data: { id: "shop-1", virtual_mode: false }, error: null };
    state.results["print_jobs.select"] = { data: [], error: null };
    expect((await get()).status).toBe(200);
    expect(virtualFilters()).toHaveLength(3);
    for (const f of virtualFilters()) expect(f).toEqual([false]);
  });

  it("keeps test jobs while the shop is in virtual mode", async () => {
    state.results["shops.select"] = { data: { id: "shop-1", virtual_mode: true }, error: null };
    state.results["print_jobs.select"] = { data: [], error: null };
    await get();
    for (const f of virtualFilters()) expect(f).toEqual([false, true]);
  });
});

describe("V-13: UPI-only payout details clear stored bank columns", () => {
  it("clear_bank nulls every bank column", () => {
    expect(validatePayoutDetails({ upi_id: "shop@upi", pan: "ABCDE1234F", clear_bank: true })).toEqual({
      upi_id: "shop@upi", pan: "ABCDE1234F", account_holder_name: null, account_number: null, ifsc_code: null, bank_name: null, branch: null,
    });
  });
  it("omitting bank fields still preserves them", () => {
    expect(validatePayoutDetails({ upi_id: "shop@upi", pan: "abcde1234f" })).toEqual({ upi_id: "shop@upi", pan: "ABCDE1234F" });
  });
  it("PAN is required and must be well-formed", () => {
    expect(typeof validatePayoutDetails({ upi_id: "shop@upi" })).toBe("string");
    expect(typeof validatePayoutDetails({ upi_id: "shop@upi", pan: "ABCD1234F" })).toBe("string");
  });
});
