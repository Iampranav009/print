import { describe, it, expect, vi, beforeEach } from "vitest";

const { state, refundFailedJob, broadcastToKiosk } = vi.hoisted(() => ({
  state: {
    waiting: [] as { id: string; status: string; shop_id: string }[],
    printers: [] as Record<string, unknown>[],
    shops: [] as { id: string; virtual_mode: boolean }[],
    failed: [] as string[],
  },
  refundFailedJob: vi.fn(),
  broadcastToKiosk: vi.fn(),
}));

// Chainable Supabase stand-in that answers per table.
function query(table: string) {
  const ops: { op: string; args: unknown[] }[] = [];
  const result = () => {
    if (table === "printers") return { data: state.printers, error: null };
    if (table === "shops") return { data: state.shops, error: null };
    const update = ops.find((o) => o.op === "update");
    if (update) {
      const id = ops.find((o) => o.op === "eq" && o.args[0] === "id")?.args[1] as string;
      state.failed.push(id);
      return { data: { id, razorpay_order_id: `order-${id}`, price_paise: 300 }, error: null };
    }
    return { data: state.waiting, error: null };
  };
  const proxy: object = new Proxy({}, {
    get(_, prop) {
      if (prop === "then") return (ok: (v: unknown) => void, fail: (e: unknown) => void) => Promise.resolve(result()).then(ok, fail);
      return (...args: unknown[]) => { ops.push({ op: String(prop), args }); return proxy; };
    },
  });
  return proxy;
}

vi.mock("@/lib/supabase", () => ({ getSupabase: () => ({ from: query }) }));
vi.mock("@/lib/refunds", () => ({ refundFailedJob }));
vi.mock("@/lib/kiosk-broadcast", () => ({ broadcastToKiosk }));

import { printerProblem, HEARTBEAT_WINDOW_MS } from "../lib/printer-online";
import { failJobsAtDisconnectedPrinters } from "../lib/retention";
import { PRINTER_DISCONNECTED_REASON } from "../lib/kiosk-events";

const NOW = Date.parse("2026-12-08T06:00:00Z");
const seen = (msAgo: number) => new Date(NOW - msAgo).toISOString();

describe("printerProblem", () => {
  it("treats test-mode and virtual shops as always ready", () => {
    expect(printerProblem({ mode: "test", online: false }, false, NOW)).toBeNull();
    expect(printerProblem(null, true, NOW)).toBeNull();
  });

  it("is disconnected with no printer, a stale heartbeat, or online=false", () => {
    expect(printerProblem(null, false, NOW)).toBe("disconnected");
    expect(printerProblem({ mode: "real", online: true, last_seen_at: seen(HEARTBEAT_WINDOW_MS + 1) }, false, NOW)).toBe("disconnected");
    expect(printerProblem({ mode: "real", online: false, last_seen_at: seen(1000) }, false, NOW)).toBe("disconnected");
    expect(printerProblem({ mode: "real", online: true, status: "offline", last_seen_at: seen(1000) }, false, NOW)).toBe("disconnected");
  });

  it("reports paper faults separately from disconnects", () => {
    expect(printerProblem({ mode: "real", online: true, status: "out_of_paper", last_seen_at: seen(1000) }, false, NOW)).toBe("hardware");
  });

  it("is ready when connected with a fresh heartbeat", () => {
    expect(printerProblem({ mode: "real", online: true, status: "online", last_seen_at: seen(1000) }, false, NOW)).toBeNull();
  });
});

describe("failJobsAtDisconnectedPrinters", () => {
  beforeEach(() => {
    refundFailedJob.mockReset();
    broadcastToKiosk.mockReset();
    state.failed = [];
    state.shops = [
      { id: "shop-off", virtual_mode: false },
      { id: "shop-on", virtual_mode: false },
      { id: "shop-paper", virtual_mode: false },
    ];
    state.printers = [
      { shop_id: "shop-off", mode: "real", online: false, last_seen_at: new Date(Date.now() - 10 * 60_000).toISOString() },
      { shop_id: "shop-on", mode: "real", online: true, status: "online", last_seen_at: new Date().toISOString() },
      { shop_id: "shop-paper", mode: "real", online: true, status: "out_of_paper", last_seen_at: new Date().toISOString() },
    ];
    state.waiting = [
      { id: "job-off", status: "dispatched", shop_id: "shop-off" },
      { id: "job-on", status: "dispatched", shop_id: "shop-on" },
      { id: "job-paper", status: "dispatched", shop_id: "shop-paper" },
      { id: "job-unknown", status: "dispatched", shop_id: "shop-missing" },
    ];
  });

  it("fails and refunds only jobs whose printer is disconnected", async () => {
    const count = await failJobsAtDisconnectedPrinters();
    expect(count).toBe(1);
    expect(state.failed).toEqual(["job-off"]);
    expect(refundFailedJob).toHaveBeenCalledOnce();
    expect(broadcastToKiosk).toHaveBeenCalledWith(
      "shop-off",
      expect.objectContaining({ type: "print:failed", jobId: "job-off", reason: PRINTER_DISCONNECTED_REASON })
    );
  });
});
