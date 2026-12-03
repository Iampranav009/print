import { readFileSync } from "node:fs";
import { describe, expect, it, vi, beforeEach } from "vitest";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("printer feed sharing", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it("serves concurrent and recent callers from one request", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: 1 }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { fetchPrinterFeed } = await import("@/components/vendor/printer-feed");
    await Promise.all([fetchPrinterFeed(), fetchPrinterFeed(), fetchPrinterFeed()]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await fetchPrinterFeed(0); // forced refresh
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not cache a failed request", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 500 }))
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { fetchPrinterFeed } = await import("@/components/vendor/printer-feed");
    await expect(fetchPrinterFeed()).rejects.toThrow();
    await expect(fetchPrinterFeed()).resolves.toEqual({});
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("connect-app wiring", () => {
  it("shows the download and connect card on the printer page and the agent page", () => {
    expect(read("app/vendor/printer/printer-client.tsx")).toContain("<ConnectAppCard");
    expect(read("app/vendor/agent-download/page.tsx")).toContain("<ConnectAppCard");
    const card = read("components/vendor/ConnectAppCard.tsx");
    expect(card).toContain("/downloads/HIMMER-Setup.exe");
    expect(card).toContain("/downloads/HIMMER-Windows7-Setup.exe");
    expect(card).toContain("/api/vendor/connection-link");
  });

  it("titles the bank page as payout details", () => {
    expect(read("components/vendor/VendorTopBar.tsx")).toContain('"/vendor/bank": "Payout details"');
  });
});
