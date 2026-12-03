import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { getVendorPayoutBalance } from "../lib/payout-balance";

const mockGetUser = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: () => mockGetUser(),
    },
  }),
}));

type TableResult = { data: unknown; error: unknown };
let mockShopRow: Record<string, unknown> | null = null;
let mockJobsRows: Array<Record<string, unknown>> = [];
let mockRequestRows: Array<Record<string, unknown>> = [];
let mockBankRow: Record<string, unknown> | null = null;
let mockRpcResult: TableResult = { data: null, error: null };
let rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];

function buildMockSupabase() {
  return {
    from(table: string) {
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        in: () => chain,
        order: () => {
          if (table === "payout_requests") {
            return Promise.resolve({ data: mockRequestRows, error: null });
          }
          return Promise.resolve({ data: [], error: null });
        },
        maybeSingle: () => {
          if (table === "shops") return Promise.resolve({ data: mockShopRow, error: null });
          if (table === "vendor_bank_details") return Promise.resolve({ data: mockBankRow, error: null });
          return Promise.resolve({ data: null, error: null });
        },
        then: (resolve: (val: TableResult) => void) => {
          if (table === "print_jobs") return resolve({ data: mockJobsRows, error: null });
          if (table === "payout_requests") return resolve({ data: mockRequestRows, error: null });
          return resolve({ data: [], error: null });
        },
      };
      return chain;
    },
    rpc: (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      return Promise.resolve(mockRpcResult);
    },
  };
}

vi.mock("@/lib/supabase", () => ({
  getSupabase: () => buildMockSupabase(),
}));

describe("V-01 + V-02: gross payout accounting & shops.commission_rate", () => {
  beforeEach(() => {
    mockGetUser.mockReset();
    mockGetUser.mockResolvedValue({ data: { user: { id: "owner-1" } } });
    mockShopRow = { id: "shop-1", name: "Test Shop", virtual_mode: false, commission_rate: 0 };
    mockJobsRows = [{ price_paise: 10_000, status: "printed", payment_method: "online", is_virtual: false }];
    mockRequestRows = [];
    mockBankRow = { shop_id: "shop-1", verified: true };
    mockRpcResult = { data: { id: "req-1", amount_paise: 10_000, platform_fee_paise: 0, net_payout_paise: 10_000 }, error: null };
    rpcCalls = [];
  });

  it("getVendorPayoutBalance reads shops.commission_rate and uses gross amount_paise", async () => {
    mockShopRow = { id: "shop-1", virtual_mode: false, commission_rate: 0.02 };
    mockRequestRows = [{ status: "pending", amount_paise: 6_000, net_payout_paise: 5_880 }];

    const bal = await getVendorPayoutBalance(buildMockSupabase() as never, "shop-1");
    expect(bal.platform_fee_bps).toBe(200);
    expect(bal.lifetime_available_paise).toBe(10_000);
    expect(bal.already_requested_paise).toBe(6_000);
    expect(bal.available_paise).toBe(4_000);
  });

  it("GET /api/vendor/wallet returns gross available balance and 0 fee bps when commission_rate=0", async () => {
    mockShopRow = { id: "shop-1", virtual_mode: false, commission_rate: 0 };
    mockRequestRows = [{ status: "paid", amount_paise: 4_000, net_payout_paise: 4_000 }];

    const { GET } = await import("../app/api/vendor/wallet/route");
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.available_paise).toBe(6_000);
    expect(body.lifetime_earned_paise).toBe(10_000);
    expect(body.withheld_paise).toBe(4_000);
    expect(body.platform_fee_bps).toBe(0);
  });

  it("GET /api/vendor/wallet sums amount_paise (not net_payout_paise) when commission_rate=0.02", async () => {
    mockShopRow = { id: "shop-1", virtual_mode: false, commission_rate: 0.02 };
    mockRequestRows = [{ status: "paid", amount_paise: 10_000, net_payout_paise: 9_800 }];

    const { GET } = await import("../app/api/vendor/wallet/route");
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.available_paise).toBe(0);
    expect(body.can_withdraw).toBe(false);
    expect(body.platform_fee_bps).toBe(200);
  });

  it("POST /api/vendor/payouts allows full gross online_collection_paise when rate=0", async () => {
    const { POST } = await import("../app/api/vendor/payouts/route");
    const req = new NextRequest("http://localhost/api/vendor/payouts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amount_paise: 10_000 }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0].args.p_amount_paise).toBe(10_000);
  });
});
