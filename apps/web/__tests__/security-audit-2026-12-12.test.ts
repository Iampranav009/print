import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { NextRequest } from "next/server";

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({
  user: null as null | { id: string; email: string },
  tables: {} as Record<string, Row[]>,
  rpcCalls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  rpcResult: { data: null as unknown, error: null as null | { message: string } },
  lastSelectColumns: {} as Record<string, string>,
  lastInCalls: {} as Record<string, Array<{ col: string; vals: unknown[] }>>,
  listUsers: [] as Array<{ id: string; email?: string; phone?: string; user_metadata?: Record<string, unknown> }>,
  authUsersById: {} as Record<string, { email?: string }>,
}));

function makeDb() {
  return {
    auth: {
      admin: {
        listUsers: async () => ({ data: { users: state.listUsers }, error: null }),
        getUserById: async (id: string) => ({ data: { user: state.authUsersById[id] ?? null }, error: null }),
      },
    },
    from(table: string) {
      const filters: Array<(r: Row) => boolean> = [];
      let patch: Row | null = null;
      let upsertRow: Row | null = null;
      let headOnly = false;
      let countMode: string | undefined;

      const run = () => {
        const rows = (state.tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
        if (patch) rows.forEach((r) => Object.assign(r, patch));
        return rows;
      };

      const q: Record<string, unknown> = {
        select: (cols?: string, opts?: { count?: string; head?: boolean }) => {
          if (cols) state.lastSelectColumns[table] = cols;
          if (opts?.head) headOnly = true;
          if (opts?.count) countMode = opts.count;
          return q;
        },
        update: (p: Row) => {
          patch = p;
          return q;
        },
        upsert: (row: Row) => {
          upsertRow = row;
          const rows = (state.tables[table] ??= []);
          const existing = rows.find((r) => r.shop_id === row.shop_id);
          if (existing) Object.assign(existing, row);
          else rows.push({ ...row });
          return q;
        },
        eq: (c: string, v: unknown) => {
          filters.push((r) => r[c] === v);
          return q;
        },
        neq: (c: string, v: unknown) => {
          filters.push((r) => r[c] !== v);
          return q;
        },
        in: (c: string, vs: unknown[]) => {
          (state.lastInCalls[table] ??= []).push({ col: c, vals: vs });
          filters.push((r) => vs.includes(r[c]));
          return q;
        },
        order: () => q,
        limit: () => q,
        maybeSingle: async () => {
          if (upsertRow) return { data: upsertRow, error: null };
          return { data: run()[0] ?? null, error: null };
        },
        single: async () => {
          if (upsertRow) return { data: upsertRow, error: null };
          const row = run()[0] ?? null;
          return row ? { data: row, error: null } : { data: null, error: { message: "Row not found" } };
        },
        then: (res: (v: unknown) => unknown) => {
          const rows = run();
          return res({
            data: headOnly ? null : rows,
            count: countMode ? rows.length : undefined,
            error: null,
          });
        },
      };
      return q;
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ fn, args });
      return state.rpcResult;
    },
  };
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: state.user } }),
    },
  }),
}));

vi.mock("@/lib/supabase", () => ({
  getSupabase: () => makeDb(),
}));

vi.mock("@/lib/kiosk-broadcast", () => ({ broadcastToKiosk: vi.fn() }));
vi.mock("@/lib/payment-success", () => ({ handlePaymentSuccess: vi.fn(async () => ({ status: 200, body: { ok: true } })) }));

const SECRET = "audit_test_cashfree_secret";
const JOB_ID_FOR_LIMITS = "66666666-6666-6666-6666-666666666666";
const SHOP_ID = "11111111-1111-1111-1111-111111111111";
const PAYOUT_ID = "22222222-2222-2222-2222-222222222222";
const OWNER_ID = "33333333-3333-3333-3333-333333333333";
const ADMIN_ID = "44444444-4444-4444-4444-444444444444";

function signWebhook(rawBody: string, tsMs: number) {
  const ts = String(tsMs);
  const sig = crypto.createHmac("sha256", SECRET).update(ts + rawBody).digest("base64");
  return { ts, sig };
}

describe("2026-12-12 security audit fixes", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CASHFREE_SECRET_KEY = SECRET;
    process.env.CASHFREE_APP_ID = "app_test";
    process.env.ADMIN_EMAILS = "admin@himmer.test";
    state.user = { id: ADMIN_ID, email: "admin@himmer.test" };
    state.rpcCalls = [];
    state.rpcResult = { data: { id: PAYOUT_ID, status: "approved" }, error: null };
    state.lastSelectColumns = {};
    state.lastInCalls = {};
    state.listUsers = [{ id: OWNER_ID, email: "owner@shop.in" }];
    state.authUsersById = { [OWNER_ID]: { email: "owner@shop.in" } };
    state.tables = {
      shops: [
        {
          id: SHOP_ID,
          name: "Test Shop",
          location: "Campus",
          status: "active",
          virtual_mode: false,
          owner_id: OWNER_ID,
          payouts_on_hold: false,
          commission_rate: 0,
        },
      ],
      vendor_profiles: [{ user_id: OWNER_ID, full_name: "Ravi Kumar", phone: "9876543210", address: "MG Road" }],
      vendor_bank_details: [
        {
          shop_id: SHOP_ID,
          account_holder_name: "Ravi Kumar",
          account_number: "91987654321099",
          ifsc_code: "SBIN0001234",
          bank_name: "SBI",
          branch: "Main",
          upi_id: "ravi@upi",
          pan: "ABCDE1234F",
          verified: false,
          cashfree_vendor_id: `shop_${SHOP_ID.replace(/-/g, "")}`,
          cashfree_status: "IN_BANK_VALIDATION",
          cashfree_status_reason: null,
          cashfree_synced_at: null,
        },
      ],
      vendor_invites: [],
      pricing: [],
      printers: [],
      agents: [],
      print_jobs: [],
      payout_requests: [],
      subscription_orders: [],
      subscription_events: [],
    };
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("H1: rejects stale/replayed Cashfree webhooks (including VENDOR_STATUS_UPDATE) and respects hold + synced_at ordering", async () => {
    const { isWebhookTimestampFresh } = await import("@/lib/cashfree");
    const now = Date.now();
    expect(isWebhookTimestampFresh(String(now), now)).toBe(true);
    expect(isWebhookTimestampFresh(String(Math.floor(now / 1000)), now)).toBe(true);
    expect(isWebhookTimestampFresh(String(now - 6 * 60_000), now)).toBe(false);
    expect(isWebhookTimestampFresh(String(now + 2 * 60_000), now)).toBe(false);
    expect(isWebhookTimestampFresh("0", now)).toBe(false);

    const { POST } = await import("@/app/api/webhooks/cashfree/route");
    const vendorId = `shop_${SHOP_ID.replace(/-/g, "")}`;
    const body = JSON.stringify({
      type: "VENDOR_STATUS_UPDATE",
      data: { merchant_vendor_id: vendorId, updated_status: "ACTIVE" },
    });

    // 1. Stale signed webhook (10 minutes old) is rejected with 401 and leaves bank unverified
    const oldSig = signWebhook(body, now - 10 * 60_000);
    const oldRes = await POST(
      new NextRequest("http://localhost/api/webhooks/cashfree", {
        method: "POST",
        headers: { "x-webhook-signature": oldSig.sig, "x-webhook-timestamp": oldSig.ts },
        body,
      })
    );
    expect(oldRes.status).toBe(401);
    expect(state.tables.vendor_bank_details[0].verified).toBe(false);

    // 2. Fresh webhook older than cashfree_synced_at is ignored
    state.tables.vendor_bank_details[0].cashfree_synced_at = new Date(now + 10_000).toISOString();
    const outOfOrderSig = signWebhook(body, now);
    const outOfOrderRes = await POST(
      new NextRequest("http://localhost/api/webhooks/cashfree", {
        method: "POST",
        headers: { "x-webhook-signature": outOfOrderSig.sig, "x-webhook-timestamp": outOfOrderSig.ts },
        body,
      })
    );
    expect(outOfOrderRes.status).toBe(200);
    expect(await outOfOrderRes.json()).toMatchObject({ ignored: "stale_event" });
    expect(state.tables.vendor_bank_details[0].verified).toBe(false);

    // 3. Fresh ACTIVE webhook for a held shop does NOT verify or activate; it re-blocks on Cashfree
    state.tables.vendor_bank_details[0].cashfree_synced_at = null;
    state.tables.shops[0].payouts_on_hold = true;
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ status: "BLOCKED" })));
    const freshSig = signWebhook(body, now);
    const heldRes = await POST(
      new NextRequest("http://localhost/api/webhooks/cashfree", {
        method: "POST",
        headers: { "x-webhook-signature": freshSig.sig, "x-webhook-timestamp": freshSig.ts },
        body,
      })
    );
    expect(heldRes.status).toBe(200);
    expect(await heldRes.json()).toMatchObject({ blocked_by_hold: true });
    expect(state.tables.vendor_bank_details[0].verified).toBe(false);
    expect(state.tables.vendor_bank_details[0].cashfree_status).toBe("BLOCKED");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ status: "BLOCKED" });
  });

  it("H2: held vendor PUT /api/vendor/bank keeps Cashfree vendor BLOCKED and resets verification/status", async () => {
    state.user = { id: OWNER_ID, email: "owner@shop.in" };
    state.tables.shops[0].payouts_on_hold = true;
    state.tables.vendor_bank_details[0].verified = true;
    state.tables.vendor_bank_details[0].cashfree_status = "ACTIVE";

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ status: "BLOCKED" })));

    const { PUT } = await import("@/app/api/vendor/bank/route");
    const res = await PUT(
      new NextRequest("http://localhost/api/vendor/bank", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          account_holder_name: "Ravi Kumar",
          account_number: "91987654321099",
          ifsc_code: "SBIN0001234",
          upi_id: "ravi@upi",
          pan: "ABCDE1234F",
        }),
      })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.bank.verified).toBe(false);
    expect(json.bank.cashfree_status).toBe("BLOCKED");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).status).toBe("BLOCKED");
  });

  it("H3: revoking bank verification stops Easy Split selection and blocks ACTIVE Cashfree vendor", async () => {
    const { splitVendorForShop } = await import("@/lib/vendor-settlement");
    state.tables.vendor_bank_details[0].cashfree_status = "ACTIVE";
    state.tables.vendor_bank_details[0].verified = true;
    expect(await splitVendorForShop(makeDb() as never, SHOP_ID)).toBe(`shop_${SHOP_ID.replace(/-/g, "")}`);

    state.tables.vendor_bank_details[0].verified = false;
    expect(await splitVendorForShop(makeDb() as never, SHOP_ID)).toBeNull();

    // Admin revoking verified: false also blocks ACTIVE Cashfree vendor
    state.tables.vendor_bank_details[0].verified = true;
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ status: "BLOCKED" })));
    const { PATCH } = await import("@/app/api/admin/vendors/bank/route");
    const res = await PATCH(
      new NextRequest("http://localhost/api/admin/vendors/bank", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shop_id: SHOP_ID, verified: false }),
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.bank.verified).toBe(false);
    expect(body.bank.cashfree_status).toBe("BLOCKED");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ status: "BLOCKED" });
  });

  it("H4: createRefund derives unique refund_id per orderId so duplicate-order and failure refunds never collide", async () => {
    const { createRefund, refundIdForOrder } = await import("@/lib/cashfree");
    const jobId = "55555555-5555-5555-5555-555555555555";
    const idA = refundIdForOrder("job_aaa_1");
    const idB = refundIdForOrder("job_bbb_2");
    expect(idA).not.toBe(idB);
    expect(idA).toMatch(/^rf_[0-9a-f]{32}$/);

    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ order_splits: [] })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ refund_id: idA, refund_status: "PENDING" })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ order_splits: [] })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ refund_id: idB, refund_status: "PENDING" })));

    await createRefund("job_aaa_1", 1000, jobId);
    await createRefund("job_bbb_2", 1000, jobId);

    const reqBodyA = JSON.parse(fetchMock.mock.calls[1][1].body);
    const reqBodyB = JSON.parse(fetchMock.mock.calls[3][1].body);
    expect(reqBodyA.refund_id).toBe(idA);
    expect(reqBodyB.refund_id).toBe(idB);
    expect(reqBodyA.refund_id).not.toBe(jobId);
  });

  it("H5: /api/admin/vendors/bank masks account_number & pan on list, ?shopId=, and PATCH, supports countOnly, and sets no-store", async () => {
    const { GET, PATCH } = await import("@/app/api/admin/vendors/bank/route");

    const listRes = await GET(new NextRequest("http://localhost/api/admin/vendors/bank"));
    expect(listRes.status).toBe(200);
    expect(listRes.headers.get("cache-control")).toBe("private, no-store");
    const listBody = await listRes.json();
    expect(listBody.banks[0].account_number).toBe("••••••••••1099");
    expect(listBody.banks[0].pan).toBe("••••••234F");

    const oneRes = await GET(new NextRequest(`http://localhost/api/admin/vendors/bank?shopId=${SHOP_ID}`));
    expect(oneRes.status).toBe(200);
    expect(oneRes.headers.get("cache-control")).toBe("private, no-store");
    const oneBody = await oneRes.json();
    expect(oneBody.bank.account_number).toBe("••••••••••1099");
    expect(oneBody.bank.pan).toBe("••••••234F");

    const countRes = await GET(new NextRequest("http://localhost/api/admin/vendors/bank?countOnly=1"));
    expect(countRes.status).toBe(200);
    expect(await countRes.json()).toEqual({ pending_count: 1 });

    const patchRes = await PATCH(
      new NextRequest("http://localhost/api/admin/vendors/bank", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shop_id: SHOP_ID, verified: true }),
      })
    );
    expect(patchRes.status).toBe(200);
    expect(patchRes.headers.get("cache-control")).toBe("private, no-store");
    const patchBody = await patchRes.json();
    expect(patchBody.bank.account_number).toBe("••••••••••1099");
    expect(patchBody.bank.pan).toBe("••••••234F");
    expect(patchBody.bank.cashfree_vendor_id).toBeUndefined();

    const missingRes = await PATCH(
      new NextRequest("http://localhost/api/admin/vendors/bank", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shop_id: "99999999-9999-9999-9999-999999999999", verified: true }),
      })
    );
    expect(missingRes.status).toBe(404);
  });

  it("H6: GET /api/admin/shops never selects or returns account_number and sets Cache-Control: private, no-store", async () => {
    const { GET } = await import("@/app/api/admin/shops/route");
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const body = await res.json();
    expect(state.lastSelectColumns.vendor_bank_details).not.toContain("account_number");
    expect(body.shops[0].bank).toBeTruthy();
    expect(body.shops[0].bank.ifsc).toBe("SBIN0001234");
  });

  it("H7: only 'printed' jobs enter manual payout balance and SQL migration restricts both RPCs to 'printed'", async () => {
    const { PAYOUT_PAID_STATUSES, getVendorPayoutBalance } = await import("@/lib/payout-balance");
    expect(PAYOUT_PAID_STATUSES).toEqual(["printed"]);

    state.tables.print_jobs = [
      { id: "j1", shop_id: SHOP_ID, price_paise: 1000, status: "printed", payment_method: "online", is_virtual: false, split_vendor_id: null },
      { id: "j2", shop_id: SHOP_ID, price_paise: 2500, status: "printing", payment_method: "online", is_virtual: false, split_vendor_id: null },
      { id: "j3", shop_id: SHOP_ID, price_paise: 3000, status: "dispatched", payment_method: "online", is_virtual: false, split_vendor_id: null },
    ];
    const bal = await getVendorPayoutBalance(makeDb() as never, SHOP_ID);
    expect(bal.available_paise).toBe(1000);
    expect(state.lastInCalls.print_jobs[0].vals).toEqual(["printed"]);

    const migrationSql = fs.readFileSync(
      path.resolve(process.cwd(), "../../supabase/migrations/20261212110000_payout_security_hardening.sql"),
      "utf8"
    );
    expect(migrationSql).toContain("set search_path = public, pg_temp");
    expect(migrationSql).toContain("and status = 'printed'");
    expect(migrationSql).not.toMatch(/\bstatus\s+in\s*\(\s*'paid'/i);
    expect(migrationSql).not.toMatch(/dispatched|awaiting_release/i);
    expect(migrationSql).toContain("for share");
    expect(migrationSql).toContain("process_vendor_payout_request");
  });

  it("H8: PATCH /api/admin/payouts validates admin_note, delegates atomically to process_vendor_payout_request RPC, and maps errors", async () => {
    const { PATCH } = await import("@/app/api/admin/payouts/route");

    const badNote = await PATCH(
      new NextRequest("http://localhost/api/admin/payouts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: PAYOUT_ID, status: "approved", admin_note: 123 }),
      })
    );
    expect(badNote.status).toBe(400);
    expect(state.rpcCalls).toHaveLength(0);

    const okRes = await PATCH(
      new NextRequest("http://localhost/api/admin/payouts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: PAYOUT_ID, status: "approved", admin_note: "  Approved  " }),
      })
    );
    expect(okRes.status).toBe(200);
    expect(state.rpcCalls).toEqual([
      {
        fn: "process_vendor_payout_request",
        args: {
          p_request_id: PAYOUT_ID,
          p_status: "approved",
          p_processed_by: ADMIN_ID,
          p_admin_note: "Approved",
        },
      },
    ]);

    for (const [errMsg, expectedStatus] of [
      ["PAYOUT_NOT_FOUND", 404],
      ["PAYOUTS_ON_HOLD", 409],
      ["BANK_NOT_VERIFIED", 409],
      ["INSUFFICIENT_BALANCE", 409],
      ["INVALID_TRANSITION:paid", 409],
    ] as const) {
      state.rpcResult = { data: null, error: { message: errMsg } };
      const r = await PATCH(
        new NextRequest("http://localhost/api/admin/payouts", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: PAYOUT_ID, status: "paid" }),
        })
      );
      expect(r.status).toBe(expectedStatus);
    }
  });

  it("H1 scope: a delayed signed non-vendor webhook (Cashfree retry) is not rejected for age", async () => {
    const { POST } = await import("@/app/api/webhooks/cashfree/route");
    const body = JSON.stringify({ type: "SOME_OTHER_EVENT", data: {} });
    const old = signWebhook(body, Date.now() - 60 * 60_000);
    const res = await POST(
      new NextRequest("http://localhost/api/webhooks/cashfree", {
        method: "POST",
        headers: { "x-webhook-signature": old.sig, "x-webhook-timestamp": old.ts },
        body,
      })
    );
    expect(res.status).not.toBe(401);
  });

  it("M4: admin payout list masks account numbers; full number only via the per-shop reveal", async () => {
    state.tables.payout_requests = [
      { id: "55555555-5555-5555-5555-555555555555", shop_id: SHOP_ID, amount_paise: 500, status: "pending", created_at: "2026-12-12T00:00:00Z" },
    ];
    const payouts = await import("@/app/api/admin/payouts/route");
    const listRes = await payouts.GET(new NextRequest("http://localhost/api/admin/payouts"));
    expect(listRes.status).toBe(200);
    expect(listRes.headers.get("cache-control")).toBe("private, no-store");
    const listText = await listRes.text();
    expect(listText).not.toContain("91987654321099");
    expect(JSON.parse(listText).requests[0].bank.account_number).toBe("••••1099");

    const bank = await import("@/app/api/admin/vendors/bank/route");
    const revealRes = await bank.GET(new NextRequest(`http://localhost/api/admin/vendors/bank?shopId=${SHOP_ID}&reveal=1`));
    expect(revealRes.status).toBe(200);
    expect(revealRes.headers.get("cache-control")).toBe("private, no-store");
    const revealed = await revealRes.json();
    expect(revealed.bank.account_number).toBe("91987654321099");
    expect(revealed.bank.pan).toBe("••••••234F");
  });

  it("M5/L3/L4: redacts sensitive data, rejects bad paise, rejects impossible dates", async () => {
    const { redactSensitive, createOrder, verifyWebhookPaymentAmountAndCurrency } = await import("@/lib/cashfree");
    const out = redactSensitive("bad account 91987654321099 pan ABCDE1234F vpa shop@upi mail a.b@x.com");
    expect(out).not.toMatch(/91987654321099|ABCDE1234F|shop@upi|a\.b@x\.com/);
    await expect(createOrder(JOB_ID_FOR_LIMITS, 12.5)).rejects.toThrow("Invalid amount");
    await expect(createOrder(JOB_ID_FOR_LIMITS, 0)).rejects.toThrow("Invalid amount");
    expect(verifyWebhookPaymentAmountAndCurrency({ payment_amount: true, payment_currency: "INR" }, 100).ok).toBe(false);
    const { parseRange } = await import("@/lib/revenue-series");
    expect(parseRange("2026-02-31", "2026-03-05", "day")).toBe("from and to must be YYYY-MM-DD");
    expect(typeof parseRange("2026-02-28", "2026-03-05", "day")).toBe("object");
  });
});
