import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { countUsageMany, PAID_JOB_STATUSES } from "../lib/subscription";

function fakeSupabase(result: { data: unknown; error: unknown }) {
  const rpc = vi.fn().mockResolvedValue(result);
  return { client: { rpc } as unknown as SupabaseClient, rpc };
}

describe("countUsageMany", () => {
  it("counts all shops in one RPC and gives 0 to shops with no period", async () => {
    const { client, rpc } = fakeSupabase({ data: [{ shop_id: "a", used: "7" }, { shop_id: "b", used: 0 }], error: null });
    const counts = await countUsageMany(client, [
      { id: "a", since: "2026-12-01T00:00:00Z" },
      { id: "b", since: "2026-12-05T00:00:00Z" },
      { id: "c", since: null },
    ]);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("count_paid_usage", {
      p_shop_ids: ["a", "b"],
      p_since: ["2026-12-01T00:00:00Z", "2026-12-05T00:00:00Z"],
      p_statuses: PAID_JOB_STATUSES,
    });
    expect(Object.fromEntries(counts)).toEqual({ a: 7, b: 0, c: 0 });
  });

  it("skips the RPC when no shop has a period", async () => {
    const { client, rpc } = fakeSupabase({ data: [], error: null });
    const counts = await countUsageMany(client, [{ id: "c", since: null }]);
    expect(rpc).not.toHaveBeenCalled();
    expect(counts.get("c")).toBe(0);
  });

  it("throws on a database error", async () => {
    const { client } = fakeSupabase({ data: null, error: { message: "boom" } });
    await expect(countUsageMany(client, [{ id: "a", since: "2026-12-01T00:00:00Z" }])).rejects.toThrow();
  });
});
