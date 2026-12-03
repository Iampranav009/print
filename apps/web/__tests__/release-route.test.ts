import { describe, it, expect, vi, beforeEach } from "vitest";
import type { NextRequest } from "next/server";

const {
  mockGetUser,
  mockJobMaybeSingle,
  mockShopMaybeSingle,
  mockUpdateMaybeSingle,
  mockIsAdmin,
} = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockJobMaybeSingle: vi.fn(),
  mockShopMaybeSingle: vi.fn(),
  mockUpdateMaybeSingle: vi.fn(),
  mockIsAdmin: vi.fn(() => false),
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

vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({
    from: (table: string) => {
      if (table === "shops") {
        return {
          select: () => ({ eq: () => ({ maybeSingle: mockShopMaybeSingle }) }),
        };
      }
      return {
        select: () => ({ eq: () => ({ maybeSingle: mockJobMaybeSingle }) }),
        update: () => ({
          eq: () => ({
            eq: () => ({
              select: () => ({ maybeSingle: mockUpdateMaybeSingle }),
            }),
          }),
        }),
      };
    },
  }),
}));

import { POST } from "../app/api/jobs/[id]/release/route";

const JOB_ID = "11111111-1111-1111-1111-111111111111";
const SHOP_ID = "22222222-2222-2222-2222-222222222222";
const OWNER_ID = "33333333-3333-3333-3333-333333333333";
const VENDOR_ID = "44444444-4444-4444-4444-444444444444";
const OTHER_ID = "55555555-5555-5555-5555-555555555555";

function makeReq(): NextRequest {
  return new Request(`http://localhost/api/jobs/${JOB_ID}/release`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  }) as unknown as NextRequest;
}

const params = Promise.resolve({ id: JOB_ID });

describe("POST /api/jobs/[id]/release", () => {
  beforeEach(() => {
    mockGetUser.mockReset();
    mockJobMaybeSingle.mockReset();
    mockShopMaybeSingle.mockReset();
    mockUpdateMaybeSingle.mockReset();
    mockIsAdmin.mockReset();
    mockIsAdmin.mockReturnValue(false);

    mockGetUser.mockResolvedValue({ data: { user: { id: VENDOR_ID, email: "vendor@example.com" } } });
    mockShopMaybeSingle.mockResolvedValue({
      data: { owner_id: VENDOR_ID, virtual_mode: false, status: "active", online_payments_enabled: true },
      error: null,
    });
    mockUpdateMaybeSingle.mockResolvedValue({ data: { id: JOB_ID }, error: null });
  });

  it("returns 401 for anonymous requests before querying DB", async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });
    const res = await POST(makeReq(), { params });
    expect(res.status).toBe(401);
    expect(mockJobMaybeSingle).not.toHaveBeenCalled();
  });

  it("returns 400 for malformed job ID", async () => {
    const res = await POST(makeReq(), { params: Promise.resolve({ id: "not-a-uuid" }) });
    expect(res.status).toBe(400);
    expect(mockJobMaybeSingle).not.toHaveBeenCalled();
  });

  it("returns 404 when job is not found", async () => {
    mockJobMaybeSingle.mockResolvedValue({ data: null, error: null });
    const res = await POST(makeReq(), { params });
    expect(res.status).toBe(404);
  });

  it("returns 403 for non-shop-owner users (including job owner customer and other users)", async () => {
    mockJobMaybeSingle.mockResolvedValue({
      data: { id: JOB_ID, shop_id: SHOP_ID, user_id: OWNER_ID, status: "awaiting_release" },
      error: null,
    });

    mockGetUser.mockResolvedValue({ data: { user: { id: OWNER_ID, email: "cust@example.com" } } });
    expect((await POST(makeReq(), { params })).status).toBe(403);

    mockGetUser.mockResolvedValue({ data: { user: { id: OTHER_ID, email: "other@example.com" } } });
    expect((await POST(makeReq(), { params })).status).toBe(403);
  });

  it("returns 400 when job is not in awaiting_release status", async () => {
    mockJobMaybeSingle.mockResolvedValue({
      data: { id: JOB_ID, shop_id: SHOP_ID, user_id: OWNER_ID, status: "printing" },
      error: null,
    });
    const res = await POST(makeReq(), { params });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/printing/);
  });

  it("returns 200 when shop owner manually releases an awaiting_release job with no code", async () => {
    mockJobMaybeSingle.mockResolvedValue({
      data: { id: JOB_ID, shop_id: SHOP_ID, user_id: OWNER_ID, status: "awaiting_release" },
      error: null,
    });
    const res = await POST(makeReq(), { params });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
  });

  it("returns 200 when admin manually releases an awaiting_release job", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: OTHER_ID, email: "admin@example.com" } } });
    mockIsAdmin.mockReturnValue(true);
    mockJobMaybeSingle.mockResolvedValue({
      data: { id: JOB_ID, shop_id: SHOP_ID, user_id: OWNER_ID, status: "awaiting_release" },
      error: null,
    });
    const res = await POST(makeReq(), { params });
    expect(res.status).toBe(200);
  });

  it("returns 409 on concurrent status change", async () => {
    mockJobMaybeSingle.mockResolvedValue({
      data: { id: JOB_ID, shop_id: SHOP_ID, user_id: OWNER_ID, status: "awaiting_release" },
      error: null,
    });
    mockUpdateMaybeSingle.mockResolvedValue({ data: null, error: null });
    const res = await POST(makeReq(), { params });
    expect(res.status).toBe(409);
  });
});
