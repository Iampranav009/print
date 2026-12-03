import { describe, it, expect, vi } from "vitest";
import { PDFDocument } from "pdf-lib";
import type { NextRequest } from "next/server";

const USER = "33333333-3333-3333-3333-333333333333";
const SHOP = "22222222-2222-2222-2222-222222222222";
const PATH = `${SHOP}/${USER}/11111111-1111-1111-1111-111111111111.pdf`;
const state = vi.hoisted(() => ({ blob: null as Blob | null }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "33333333-3333-3333-3333-333333333333" } } }) } }),
}));
vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({
    storage: { from: () => ({ download: async () => ({ data: state.blob, error: null }) }) },
  }),
}));

import { POST } from "../app/api/uploads/page-count/route";

async function run(pages: number) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([10, 10]);
  state.blob = new Blob([new Uint8Array(await doc.save())]);
  const req = new Request("http://localhost/api/uploads/page-count", {
    method: "POST",
    body: JSON.stringify({ path: PATH }),
  }) as unknown as NextRequest;
  return POST(req);
}

describe("POST /api/uploads/page-count page cap", () => {
  it("accepts 1000 pages", async () => {
    const res = await run(1000);
    expect(res.status).toBe(200);
    expect((await res.json()).pageCount).toBe(1000);
  }, 30000);
  it("rejects 1001 pages with a friendly 422", async () => {
    const res = await run(1001);
    expect(res.status).toBe(422);
    expect((await res.json()).error).toMatch(/maximum is 1000 pages/);
  }, 30000);
});
