import { describe, it, expect, vi, beforeEach } from "vitest";
import type { NextRequest } from "next/server";

const SHOP_ID = "22222222-2222-2222-2222-222222222222";
const SHOP_ID_2 = "88888888-8888-8888-8888-888888888888";
const VENDOR_ID = "44444444-4444-4444-4444-444444444444";
const AGENT_ID = "77777777-7777-7777-7777-777777777777";
const JOB_ID = "11111111-1111-1111-1111-111111111111";

const {
  mockGetUser,
  mockIsAdmin,
  mockResolveAgentToken,
  mockShopSingle,
  mockPrinterSingle,
  mockPrinterUpdate,
  mockAgentUpdate,
  mockJobSingle,
  mockJobUpdate,
  mockPayoutJobs,
  mockPayoutRequests,
  mockBankRow,
  mockVirtualStuckRows,
  mockTransitionMaybeSingle,
} = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockIsAdmin: vi.fn(() => false),
  mockResolveAgentToken: vi.fn(),
  mockShopSingle: vi.fn(),
  mockPrinterSingle: vi.fn(),
  mockPrinterUpdate: vi.fn(),
  mockAgentUpdate: vi.fn(),
  mockJobSingle: vi.fn(),
  mockJobUpdate: vi.fn(),
  mockPayoutJobs: vi.fn(),
  mockPayoutRequests: vi.fn(),
  mockBankRow: vi.fn(),
  mockVirtualStuckRows: vi.fn(),
  mockTransitionMaybeSingle: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: mockGetUser,
    },
  }),
}));

vi.mock("@/lib/admin", () => ({
  isAdmin: mockIsAdmin,
}));

vi.mock("@/lib/vendor-server", () => ({
  getVendorShopId: vi.fn(async () => SHOP_ID),
  getVendorPrinterData: vi.fn(async () => ({
    printer: null,
    mode: "real",
    connection_status: "offline",
  })),
}));

vi.mock("@/lib/agent-auth", () => ({
  resolveAgentToken: mockResolveAgentToken,
}));

vi.mock("@/lib/printer-presence", () => ({
  printerReady: vi.fn(() => true),
}));

vi.mock("@/lib/refunds", () => ({
  refundFailedJob: vi.fn(),
}));

vi.mock("@/lib/retention", () => ({
  deleteDocuments: vi.fn(async () => undefined),
  scheduleCleanup: vi.fn(),
}));

vi.mock("@/lib/kiosk-broadcast", () => ({
  broadcastToKiosk: vi.fn(async () => undefined),
}));

vi.mock("next/server", async () => {
  const actual = await vi.importActual<typeof import("next/server")>("next/server");
  return {
    ...actual,
    after: vi.fn((fn: () => unknown) => {
      void fn();
    }),
  };
});

vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({
    from: (table: string) => {
      if (table === "shops") {
        return {
          select: (cols: string) => ({
            eq: (_col: string, val: unknown) => {
              if (cols === "id" && val === true) {
                return Promise.resolve({ data: [{ id: SHOP_ID }, { id: SHOP_ID_2 }], error: null });
              }
              return {
                maybeSingle: mockShopSingle,
                single: mockShopSingle,
              };
            },
          }),
          update: () => ({
            eq: () => Promise.resolve({ error: null }),
          }),
        };
      }
      if (table === "printers") {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: () => ({ maybeSingle: mockPrinterSingle }),
              }),
            }),
          }),
          update: (patch: unknown) => {
            mockPrinterUpdate(patch);
            return {
              eq: () => ({
                select: () => ({
                  maybeSingle: async () => ({ data: { id: "printer-1" }, error: null }),
                }),
              }),
            };
          },
        };
      }
      if (table === "agents") {
        return {
          update: (patch: unknown) => {
            mockAgentUpdate(patch);
            return {
              eq: () => Promise.resolve({ error: null }),
            };
          },
        };
      }
      if (table === "vendor_bank_details") {
        return {
          select: () => ({
            eq: () => ({ maybeSingle: mockBankRow }),
          }),
        };
      }
      if (table === "payout_requests") {
        return {
          select: () => ({
            eq: () => ({
              order: mockPayoutRequests,
            }),
          }),
        };
      }
      // print_jobs
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: mockJobSingle,
            in: () => mockPayoutJobs(),
          }),
          in: (col: string) => {
            if (col === "shop_id") {
              return {
                in: () => ({
                  order: () => ({
                    limit: mockVirtualStuckRows,
                  }),
                }),
              };
            }
            return {
              eq: () => ({
                neq: () => mockPayoutJobs(),
              }),
            };
          },
        }),
        update: (patch: unknown) => {
          mockJobUpdate(patch);
          return {
            eq: () => ({
              eq: () => ({
                select: () => ({ maybeSingle: mockTransitionMaybeSingle }),
              }),
              in: () => ({
                select: () => ({ maybeSingle: mockTransitionMaybeSingle }),
              }),
            }),
          };
        },
      };
    },
  }),
}));

import { PUT as putVendorPrinter } from "../app/api/vendor/printer/route";
import { GET as getVendorPayouts, POST as postVendorPayouts } from "../app/api/vendor/payouts/route";
import { POST as postHeartbeat } from "../app/api/agent/heartbeat/route";
import { GET as getAgentJob } from "../app/api/agent/jobs/[id]/route";
import { POST as postAgentJobStatus } from "../app/api/agent/jobs/[id]/status/route";
import { advancePendingVirtualJobs } from "../lib/virtual-print";

describe("SEC-10 virtual_mode gates & agent endpoints", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsAdmin.mockReturnValue(false);
    mockGetUser.mockResolvedValue({ data: { user: { id: VENDOR_ID, email: "vendor@example.com" } } });
    mockResolveAgentToken.mockResolvedValue({ agentId: AGENT_ID, shopId: SHOP_ID });
    mockShopSingle.mockResolvedValue({
      data: {
        id: SHOP_ID,
        name: "Pilot",
        virtual_mode: false,
        sound_enabled: true,
        sound_language: "en",
        sound_volume: 80,
      },
      error: null,
    });
    mockPrinterSingle.mockResolvedValue({
      data: { id: "printer-1", os_printer_name: "HP LaserJet", mode: "real" },
      error: null,
    });
    mockTransitionMaybeSingle.mockResolvedValue({ data: { id: JOB_ID }, error: null });
    mockBankRow.mockResolvedValue({ data: { shop_id: SHOP_ID, verified: true }, error: null });
    mockPayoutRequests.mockResolvedValue({ data: [], error: null });
    mockPayoutJobs.mockResolvedValue({ data: [{ price_paise: 10000, payment_method: "online", is_virtual: false }], error: null });
    mockVirtualStuckRows.mockResolvedValue({ data: [], error: null });
  });

  it("PUT /api/vendor/printer blocks non-admin from toggling mode / virtual_mode (403) and allows admin", async () => {
    const nonAdminMode = await putVendorPrinter(
      new Request("http://localhost/api/vendor/printer", {
        method: "PUT",
        body: JSON.stringify({ mode: "test" }),
      }) as unknown as NextRequest
    );
    expect(nonAdminMode.status).toBe(403);

    const nonAdminVirtual = await putVendorPrinter(
      new Request("http://localhost/api/vendor/printer", {
        method: "PUT",
        body: JSON.stringify({ virtual_mode: true }),
      }) as unknown as NextRequest
    );
    expect(nonAdminVirtual.status).toBe(403);

    // Sound-only update by non-admin succeeds
    const nonAdminSound = await putVendorPrinter(
      new Request("http://localhost/api/vendor/printer", {
        method: "PUT",
        body: JSON.stringify({ sound_enabled: false }),
      }) as unknown as NextRequest
    );
    expect(nonAdminSound.status).toBe(200);

    // Admin can toggle mode
    mockIsAdmin.mockReturnValueOnce(true);
    const adminMode = await putVendorPrinter(
      new Request("http://localhost/api/vendor/printer", {
        method: "PUT",
        body: JSON.stringify({ mode: "test" }),
      }) as unknown as NextRequest
    );
    expect(adminMode.status).toBe(200);
  });

  it("Payout GET zeroes accrued revenue and POST returns 403 while virtual_mode is true", async () => {
    mockShopSingle.mockResolvedValue({
      data: { id: SHOP_ID, name: "Virtual Shop", virtual_mode: true },
      error: null,
    });

    const getRes = await getVendorPayouts();
    expect(getRes.status).toBe(200);
    const getBody = await getRes.json();
    expect(getBody.available_paise).toBe(0);
    expect(getBody.gross_revenue_paise).toBe(0);

    const postRes = await postVendorPayouts(
      new Request("http://localhost/api/vendor/payouts", {
        method: "POST",
        body: JSON.stringify({ amount_paise: 1000 }),
      }) as unknown as NextRequest
    );
    expect(postRes.status).toBe(403);
  });

  it("advancePendingVirtualJobs advances stuck dispatched and printing virtual jobs", async () => {
    const staleAt = new Date(Date.now() - 60_000).toISOString();
    mockVirtualStuckRows.mockResolvedValue({
      data: [
        { id: JOB_ID, shop_id: SHOP_ID, status: "printing", file_path: null, updated_at: staleAt, created_at: staleAt },
        { id: "99999999-9999-9999-9999-999999999999", shop_id: SHOP_ID_2, status: "dispatched", file_path: null, updated_at: staleAt, created_at: staleAt },
      ],
      error: null,
    });

    const moved = await advancePendingVirtualJobs();
    expect(moved).toBe(2);
    expect(mockJobUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: "printing" }));
    expect(mockJobUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: "printed" }));
  });

  it("POST /api/agent/heartbeat validates & persists paper_jam / out_of_paper / offline / online", async () => {
    const badRes = await postHeartbeat(
      new Request("http://localhost/api/agent/heartbeat", {
        method: "POST",
        headers: { authorization: "Bearer token" },
        body: JSON.stringify({ printerStatus: "bogus" }),
      }) as unknown as NextRequest
    );
    expect(badRes.status).toBe(400);

    for (const status of ["paper_jam", "out_of_paper", "offline"] as const) {
      mockPrinterUpdate.mockClear();
      const res = await postHeartbeat(
        new Request("http://localhost/api/agent/heartbeat", {
          method: "POST",
          headers: { authorization: "Bearer token" },
          body: JSON.stringify({ printerStatus: status }),
        }) as unknown as NextRequest
      );
      expect(res.status).toBe(200);
      expect(mockPrinterUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ status, online: false })
      );
    }

    mockPrinterUpdate.mockClear();
    const onlineRes = await postHeartbeat(
      new Request("http://localhost/api/agent/heartbeat", {
        method: "POST",
        headers: { authorization: "Bearer token" },
        body: JSON.stringify({ printerStatus: "online", discoveredPrinters: [{ name: "HP LaserJet" }] }),
      }) as unknown as NextRequest
    );
    expect(onlineRes.status).toBe(200);
    expect(mockPrinterUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ status: "online", online: true })
    );
  });

  it("GET /api/agent/jobs/[id] checks auth, UUID, and shop scoping", async () => {
    mockResolveAgentToken.mockResolvedValueOnce(null);
    expect((await getAgentJob(new Request("http://localhost") as unknown as NextRequest, { params: Promise.resolve({ id: JOB_ID }) })).status).toBe(401);

    expect((await getAgentJob(new Request("http://localhost") as unknown as NextRequest, { params: Promise.resolve({ id: "bad" }) })).status).toBe(400);

    mockJobSingle.mockResolvedValueOnce({
      data: { id: JOB_ID, shop_id: "99999999-9999-9999-9999-999999999999", status: "printing", updated_at: "2026-12-03T00:00:00Z" },
      error: null,
    });
    expect((await getAgentJob(new Request("http://localhost") as unknown as NextRequest, { params: Promise.resolve({ id: JOB_ID }) })).status).toBe(404);

    mockJobSingle.mockResolvedValueOnce({
      data: { id: JOB_ID, shop_id: SHOP_ID, status: "printing", updated_at: "2026-12-03T00:00:00Z" },
      error: null,
    });
    const okRes = await getAgentJob(new Request("http://localhost") as unknown as NextRequest, { params: Promise.resolve({ id: JOB_ID }) });
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({
      id: JOB_ID,
      status: "printing",
      updatedAt: "2026-12-03T00:00:00Z",
    });
  });

  it("POST /api/agent/jobs/[id]/status is idempotent on terminal states and stores optional spoolerJobId", async () => {
    // Late 'printed' on already-refunded job returns 200 idempotently with current state
    mockJobSingle.mockResolvedValueOnce({
      data: {
        id: JOB_ID,
        status: "refunded",
        shop_id: SHOP_ID,
        razorpay_order_id: null,
        price_paise: 1200,
        file_path: null,
        updated_at: "2026-12-03T00:00:00Z",
      },
      error: null,
    });
    const lateRes = await postAgentJobStatus(
      new Request("http://localhost", {
        method: "POST",
        body: JSON.stringify({ status: "printed", spoolerJobId: "cups-42" }),
      }) as unknown as NextRequest,
      { params: Promise.resolve({ id: JOB_ID }) }
    );
    expect(lateRes.status).toBe(200);
    const lateBody = await lateRes.json();
    expect(lateBody).toEqual({
      ok: true,
      alreadyRecorded: true,
      id: JOB_ID,
      status: "refunded",
      updatedAt: "2026-12-03T00:00:00Z",
    });
    expect(mockJobUpdate).not.toHaveBeenCalled();

    // Valid transition from dispatched -> printing persists spoolerJobId
    mockJobSingle.mockResolvedValueOnce({
      data: {
        id: JOB_ID,
        status: "dispatched",
        shop_id: SHOP_ID,
        razorpay_order_id: null,
        price_paise: 1200,
        file_path: null,
        updated_at: "2026-12-03T00:00:00Z",
      },
      error: null,
    });
    const printRes = await postAgentJobStatus(
      new Request("http://localhost", {
        method: "POST",
        body: JSON.stringify({ status: "printing", spoolerJobId: "win-spool-77" }),
      }) as unknown as NextRequest,
      { params: Promise.resolve({ id: JOB_ID }) }
    );
    expect(printRes.status).toBe(200);
    expect(mockJobUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ status: "printing", spooler_job_id: "win-spool-77" })
    );
  });
});
