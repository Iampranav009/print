import { describe, it, expect, vi, beforeEach } from "vitest";
import type { NextRequest } from "next/server";

const JOB_ID = "11111111-1111-1111-1111-111111111111";
const SHOP_ID = "22222222-2222-2222-2222-222222222222";
const OWNER_ID = "33333333-3333-3333-3333-333333333333";
const VENDOR_ID = "44444444-4444-4444-4444-444444444444";
const OTHER_ID = "55555555-5555-5555-5555-555555555555";
const FILE_ID = "66666666-6666-6666-6666-666666666666";

const {
  mockGetUser,
  mockIsAdmin,
  mockJobMaybeSingle,
  mockShopMaybeSingle,
  mockJobPayUpdateMaybeSingle,
  mockPaymentUpsert,
  mockHistoryLimit,
  mockKioskReadyLimit,
  mockKioskRecentLimit,
  mockIsCashfreeProduction,
  mockCreateOrder,
} = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockIsAdmin: vi.fn(() => false),
  mockJobMaybeSingle: vi.fn(),
  mockShopMaybeSingle: vi.fn(),
  mockJobPayUpdateMaybeSingle: vi.fn(),
  mockPaymentUpsert: vi.fn(),
  mockHistoryLimit: vi.fn(),
  mockKioskReadyLimit: vi.fn(),
  mockKioskRecentLimit: vi.fn(),
  mockIsCashfreeProduction: vi.fn(() => false),
  mockCreateOrder: vi.fn(),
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

vi.mock("@/lib/retention", () => ({
  scheduleCleanup: vi.fn(),
}));

vi.mock("@/lib/cashfree", () => ({
  isCashfreeProduction: mockIsCashfreeProduction,
  createOrder: mockCreateOrder,
  fetchRefund: vi.fn(async () => null),
}));

vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({
    // /api/jobs now starts its independent lookups together, so these must exist even for early-exit cases.
    storage: { from: () => ({ download: async () => ({ data: null, error: { message: "missing" } }) }) },
    from: (table: string) => {
      if (table === "pricing") {
        return { select: () => ({ eq: () => ({ single: async () => ({ data: null, error: null }) }) }) };
      }
      if (table === "printers") {
        const livePrinter = { shop_id: SHOP_ID, mode: "real", online: true, status: "online", last_seen_at: new Date().toISOString() };
        return {
          select: () => ({
            eq: () => ({ order: () => ({ limit: () => ({ maybeSingle: async () => ({ data: livePrinter, error: null }) }) }) }),
            in: () => ({ order: async () => ({ data: [livePrinter], error: null }) }),
          }),
        };
      }
      if (table === "shops") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: mockShopMaybeSingle,
              eq: () => ({
                not: () => ({
                  not: () => Promise.resolve({ data: [], error: null }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === "payments") {
        return {
          select: () => ({ eq: () => ({ maybeSingle: vi.fn(async () => ({ data: null, error: null })) }) }),
          upsert: mockPaymentUpsert,
        };
      }
      // print_jobs
      return {
        select: (cols: string) => ({
          eq: () => {
            if (cols.includes("shops:shop_id")) {
              return { order: () => ({ limit: mockHistoryLimit }) };
            }
            if (cols.includes("display_name")) {
              return {
                in: (col: string, vals: string[]) => ({
                  order: () => ({
                    limit: vals.includes("printed") ? mockKioskRecentLimit : mockKioskReadyLimit,
                  }),
                }),
              };
            }
            if (cols === "id, status, created_at, updated_at") {
              return {
                in: () => ({
                  order: () => ({
                    limit: vi.fn(async () => ({ data: [{ id: JOB_ID, status: "paid", updated_at: new Date().toISOString() }], error: null })),
                  }),
                }),
              };
            }
            return {
              maybeSingle: async () => {
                const res = await mockJobMaybeSingle();
                if (!res?.data) return res;
                const wanted = cols.split(",").map((s) => s.trim());
                const projected: Record<string, unknown> = {};
                for (const key of wanted) {
                  if (key in res.data) projected[key] = res.data[key];
                }
                return { ...res, data: projected };
              },
            };
          },
        }),
        update: () => ({
          eq: () => ({
            in: () => ({
              select: () => ({ maybeSingle: mockJobPayUpdateMaybeSingle }),
            }),
          }),
        }),
      };
    },
  }),
}));

import { authorizeJobAccess } from "../lib/jobs";
import { safeParseJson, isValidUploadPath } from "../lib/upload-security";
import { GET as getJob } from "../app/api/jobs/[id]/route";
import { POST as payJob } from "../app/api/jobs/[id]/pay/route";
import { POST as createJob } from "../app/api/jobs/route";
import { GET as getHistory } from "../app/api/history/route";
import { GET as getKioskActive } from "../app/api/kiosk/[shopId]/active/route";
import { GET as getNearbyShops } from "../app/api/shops/nearby/route";

describe("Job auth matrix & exposure minimization", () => {
  const baseJob = {
    id: JOB_ID,
    shop_id: SHOP_ID,
    user_id: OWNER_ID,
    status: "priced",
    price_paise: 1200,
    pages: 2,
    copies: 1,
    color: false,
    paper: "A4",
    duplex: false,
    orientation: "portrait",
    razorpay_order_id: null,
    payment_method: "online",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    release_code: "1234",
  };

  const baseShop = {
    owner_id: VENDOR_ID,
    virtual_mode: false,
    status: "active",
    online_payments_enabled: true,
    cash_payments_enabled: false,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockIsAdmin.mockReturnValue(false);
    mockIsCashfreeProduction.mockReturnValue(false);
    mockGetUser.mockResolvedValue({ data: { user: { id: OWNER_ID, email: "owner@example.com", user_metadata: {} } } });
    mockJobMaybeSingle.mockResolvedValue({ data: baseJob, error: null });
    mockShopMaybeSingle.mockResolvedValue({ data: baseShop, error: null });
    mockJobPayUpdateMaybeSingle.mockResolvedValue({ data: { id: JOB_ID }, error: null });
    mockPaymentUpsert.mockResolvedValue({ error: null });
    mockCreateOrder.mockResolvedValue({ orderId: "cf_order_1", paymentSessionId: "session_1" });
    mockHistoryLimit.mockResolvedValue({
      data: [
        {
          id: JOB_ID,
          shop_id: SHOP_ID,
          status: "printed",
          price_paise: 1200,
          pages: 2,
          copies: 1,
          color: false,
          paper: "A4",
          duplex: false,
          orientation: "portrait",
          file_path: `${SHOP_ID}/${OWNER_ID}/${FILE_ID}.pdf`,
          file_mime: "application/pdf",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          shops: { name: "Test Shop", location: "Campus" },
        },
      ],
      error: null,
    });
    mockKioskReadyLimit.mockResolvedValue({
      data: [{ id: JOB_ID, shop_id: SHOP_ID, display_name: "Alice", status: "printing", price_paise: 1200, created_at: "", updated_at: "" }],
      error: null,
    });
    mockKioskRecentLimit.mockResolvedValue({ data: [], error: null });
  });

  it("authorizeJobAccess enforces 401 -> 400 -> 404 -> 403 precedence", async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null } });
    const anon = await authorizeJobAccess(JOB_ID);
    expect(anon.ok).toBe(false);
    if (!anon.ok) expect(anon.status).toBe(401);
    expect(mockJobMaybeSingle).not.toHaveBeenCalled();

    const badId = await authorizeJobAccess("bad-uuid");
    expect(badId.ok).toBe(false);
    if (!badId.ok) expect(badId.status).toBe(400);
    expect(mockJobMaybeSingle).not.toHaveBeenCalled();

    mockJobMaybeSingle.mockResolvedValueOnce({ data: null, error: null });
    const missing = await authorizeJobAccess(JOB_ID);
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.status).toBe(404);

    mockGetUser.mockResolvedValueOnce({ data: { user: { id: OTHER_ID, email: "other@example.com" } } });
    const other = await authorizeJobAccess(JOB_ID);
    expect(other.ok).toBe(false);
    if (!other.ok) expect(other.status).toBe(403);
  });

  it("authorizeJobAccess allows owner, shop owner, and admin (unless shopOwnerOrAdminOnly)", async () => {
    const ownerRes = await authorizeJobAccess(JOB_ID);
    expect(ownerRes.ok).toBe(true);

    const ownerRestricted = await authorizeJobAccess(JOB_ID, { shopOwnerOrAdminOnly: true });
    expect(ownerRestricted.ok).toBe(false);
    if (!ownerRestricted.ok) expect(ownerRestricted.status).toBe(403);

    mockGetUser.mockResolvedValueOnce({ data: { user: { id: VENDOR_ID, email: "vendor@example.com" } } });
    const shopOwnerRes = await authorizeJobAccess(JOB_ID, { shopOwnerOrAdminOnly: true });
    expect(shopOwnerRes.ok).toBe(true);

    mockGetUser.mockResolvedValueOnce({ data: { user: { id: OTHER_ID, email: "admin@example.com" } } });
    mockIsAdmin.mockReturnValueOnce(true);
    const adminRes = await authorizeJobAccess(JOB_ID, { shopOwnerOrAdminOnly: true });
    expect(adminRes.ok).toBe(true);
  });

  it("GET /api/jobs/[id] enforces auth and strips internal fields & release_code", async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null } });
    expect((await getJob({} as NextRequest, { params: Promise.resolve({ id: JOB_ID }) })).status).toBe(401);

    mockGetUser.mockResolvedValueOnce({ data: { user: { id: OTHER_ID } } });
    expect((await getJob({} as NextRequest, { params: Promise.resolve({ id: JOB_ID }) })).status).toBe(403);

    const res = await getJob({} as NextRequest, { params: Promise.resolve({ id: JOB_ID }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.job.id).toBe(JOB_ID);
    expect("release_code" in body.job).toBe(false);
    expect("shop_owner_id" in body.job).toBe(false);
    expect("user_id" in body.job).toBe(false);
  });

  it("POST /api/jobs/[id]/pay blocks wrong user (403) and production virtual_mode (403), allows owner", async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: OTHER_ID } } });
    expect((await payJob({} as NextRequest, { params: Promise.resolve({ id: JOB_ID }) })).status).toBe(403);
    expect(mockCreateOrder).not.toHaveBeenCalled();

    mockShopMaybeSingle.mockResolvedValueOnce({
      data: { ...baseShop, virtual_mode: true },
      error: null,
    });
    mockIsCashfreeProduction.mockReturnValueOnce(true);
    const blockedVirtual = await payJob({} as NextRequest, { params: Promise.resolve({ id: JOB_ID }) });
    expect(blockedVirtual.status).toBe(403);
    expect(mockCreateOrder).not.toHaveBeenCalled();

    const okRes = await payJob({} as NextRequest, { params: Promise.resolve({ id: JOB_ID }) });
    expect(okRes.status).toBe(200);
    const body = await okRes.json();
    expect(body.orderId).toBe("cf_order_1");
    expect(body.paymentSessionId).toBe("session_1");
  });

  it("POST /api/jobs requires auth, user-scoped filePath, and blocks production virtual_mode online jobs", async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null } });
    const anonReq = new Request("http://localhost/api/jobs", {
      method: "POST",
      body: JSON.stringify({}),
    }) as unknown as NextRequest;
    expect((await createJob(anonReq)).status).toBe(401);

    // Path belonging to another user fails before DB calls
    const wrongOwnerReq = new Request("http://localhost/api/jobs", {
      method: "POST",
      body: JSON.stringify({
        shopId: SHOP_ID,
        filePath: `${SHOP_ID}/${OTHER_ID}/${FILE_ID}.pdf`,
        options: { copies: 1, color: false, orientation: "portrait", paper: "A4", duplex: false },
      }),
    }) as unknown as NextRequest;
    expect((await createJob(wrongOwnerReq)).status).toBe(400);

    // Production virtual_mode shop blocks real online payments
    mockIsCashfreeProduction.mockReturnValueOnce(true);
    mockShopMaybeSingle.mockResolvedValueOnce({
      data: { id: SHOP_ID, status: "active", virtual_mode: true, cash_payments_enabled: false, online_payments_enabled: true },
      error: null,
    });
    const prodVirtualReq = new Request("http://localhost/api/jobs", {
      method: "POST",
      body: JSON.stringify({
        shopId: SHOP_ID,
        filePath: `${SHOP_ID}/${OWNER_ID}/${FILE_ID}.pdf`,
        options: { copies: 1, color: false, orientation: "portrait", paper: "A4", duplex: false },
      }),
    }) as unknown as NextRequest;
    expect((await createJob(prodVirtualReq)).status).toBe(403);
  });

  it("isValidUploadPath strictly enforces expectedUserId 3-segment paths", () => {
    expect(isValidUploadPath(`${SHOP_ID}/${OWNER_ID}/${FILE_ID}.pdf`, SHOP_ID, OWNER_ID)).toBe(true);
    expect(isValidUploadPath(`${SHOP_ID}/${OTHER_ID}/${FILE_ID}.pdf`, SHOP_ID, OWNER_ID)).toBe(false);
    expect(isValidUploadPath(`${SHOP_ID}/${FILE_ID}.pdf`, SHOP_ID, OWNER_ID)).toBe(false);
  });

  it("GET /api/history and GET /api/kiosk/[shopId]/active never emit release_code", async () => {
    const histRes = await getHistory();
    expect(histRes.status).toBe(200);
    const histBody = await histRes.json();
    expect(histBody.jobs).toHaveLength(1);
    expect("release_code" in histBody.jobs[0]).toBe(false);

    const badKiosk = await getKioskActive({} as NextRequest, { params: Promise.resolve({ shopId: "bad" }) });
    expect(badKiosk.status).toBe(400);

    const kioskRes = await getKioskActive({} as NextRequest, { params: Promise.resolve({ shopId: SHOP_ID }) });
    expect(kioskRes.status).toBe(200);
    const kioskBody = await kioskRes.json();
    expect(kioskBody.active).toBeTruthy();
    expect("release_code" in kioskBody.active).toBe(false);
    expect(kioskBody.queue).toEqual([]);
  });

  it("SEC-16 validation helpers and nearby query bounds return 400 cleanly", async () => {
    const badJson = new Request("http://localhost/x", { method: "POST", body: "{not-json" });
    const parsedBad = await safeParseJson(badJson);
    expect(parsedBad.ok).toBe(false);
    if (!parsedBad.ok) expect(parsedBad.response.status).toBe(400);

    const arrJson = new Request("http://localhost/x", { method: "POST", body: "[1,2]" });
    const parsedArr = await safeParseJson(arrJson);
    expect(parsedArr.ok).toBe(false);
    if (!parsedArr.ok) expect(parsedArr.response.status).toBe(400);

    const nearbyBad = await getNearbyShops(
      new Request("http://localhost/api/shops/nearby?lat=999&lng=77&radius=10") as unknown as NextRequest
    );
    expect(nearbyBad.status).toBe(400);

    const nearbyBadRadius = await getNearbyShops(
      new Request("http://localhost/api/shops/nearby?lat=12.9&lng=77.5&radius=5000") as unknown as NextRequest
    );
    expect(nearbyBadRadius.status).toBe(400);
  });
});
