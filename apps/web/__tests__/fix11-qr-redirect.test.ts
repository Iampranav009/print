import { describe, expect, it } from "vitest";
import { isCrawler } from "@/lib/crawler";

describe("QR landing: who skips the shop page", () => {
  it("sends phones and desktop browsers to the upload page", () => {
    expect(isCrawler("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126 Mobile Safari/537.36")).toBe(false);
    expect(isCrawler("Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1")).toBe(false);
  });
  it("keeps the shop page for link previews and search bots", () => {
    for (const ua of ["WhatsApp/2.24.1", "facebookexternalhit/1.1", "Twitterbot/1.0", "Mozilla/5.0 (compatible; Googlebot/2.1)", "Slackbot-LinkExpanding 1.0", "TelegramBot (like TwitterBot)", null, ""]) {
      expect(isCrawler(ua)).toBe(true);
    }
  });
});

describe("proxy: /s/<shop> redirect", () => {
  const ID = "43d2572c-2e50-45d9-ac5c-2ae5b190a3bc";
  const run = async (path: string, ua: string) => {
    const { proxy } = await import("@/proxy");
    const { NextRequest } = await import("next/server");
    return proxy(new NextRequest(`https://himmer.in${path}`, { headers: { "user-agent": ua } }));
  };
  const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1";

  it("redirects a phone scan straight to the upload page", async () => {
    const res = await run(`/s/${ID}`, PHONE);
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname + new URL(res.headers.get("location")!).search).toBe(`/app/print?shop=${ID}`);
  });
  it("lets link-preview bots and the share image through", async () => {
    expect((await run(`/s/${ID}`, "WhatsApp/2.24.1")).headers.get("location")).toBeNull();
    expect((await run(`/s/${ID}/opengraph-image`, PHONE)).headers.get("location")).toBeNull();
  });
});
