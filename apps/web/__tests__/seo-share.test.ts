import { describe, expect, it, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

vi.mock("next/font/google", () => ({
  Manrope: () => ({ variable: "--font-himmer", className: "font-manrope" }),
}));

const mockGetPublicShop = vi.fn();
const mockGetActivePublicShopEntries = vi.fn();

vi.mock("@/lib/public-shop", async () => {
  const actual = await vi.importActual<typeof import("@/lib/public-shop")>("@/lib/public-shop");
  return {
    ...actual,
    getPublicShop: (...args: unknown[]) => mockGetPublicShop(...args),
    getActivePublicShopEntries: (...args: unknown[]) => mockGetActivePublicShopEntries(...args),
  };
});

import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { metadata as rootMetadata } from "@/app/layout";
import { metadata as homeMetadata } from "@/app/page";
import { metadata as vendorsMetadata } from "@/app/for-vendors/page";
import { metadata as supportMetadata } from "@/app/support/page";
import { metadata as privacyMetadata } from "@/app/privacy/page";
import { metadata as termsMetadata } from "@/app/terms/page";
import { metadata as refundMetadata } from "@/app/refund/page";
import { metadata as vendorPrivacyMetadata } from "@/app/legal/vendor-privacy/page";
import { metadata as vendorTermsMetadata } from "@/app/legal/vendor-terms/page";
import { metadata as notFoundMetadata } from "@/app/not-found";
import { metadata as previewCheckMetadata } from "@/app/preview-check/layout";
import ShopSharePage, {
  dynamicParams as shopPageDynamicParams,
  generateMetadata as generateShopMetadata,
  generateStaticParams as generateShopStaticParams,
  revalidate as shopPageRevalidate,
} from "@/app/s/[shopId]/page";
import ShopOgImage, {
  generateStaticParams as generateShopOgStaticParams,
  revalidate as shopOgRevalidate,
} from "@/app/s/[shopId]/opengraph-image";
import nextConfig from "@/next.config";
import RootOgImage from "@/app/opengraph-image";
import VendorsOgImage from "@/app/for-vendors/opengraph-image";
import {
  breadcrumbSchema,
  forVendorsJsonLd,
  homeJsonLd,
  orgSchema,
  serializeJsonLd,
  shopWebPageSchema,
  supportJsonLd,
  websiteSchema,
} from "@/components/seo/schemas";

const SHOP_UUID = "11111111-2222-4333-8444-555555555555";

describe("SEO: robots & sitemap", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("robots allows public pages including /s/ and blocks private app/vendor/admin routes", () => {
    const config = robots();
    expect(config.sitemap).toBe("https://www.himmer.in/sitemap.xml");
    const rule = Array.isArray(config.rules) ? config.rules[0] : config.rules;
    const allow = Array.isArray(rule.allow) ? rule.allow : [rule.allow];
    const disallow = Array.isArray(rule.disallow) ? rule.disallow : [rule.disallow];

    expect(allow).toEqual(expect.arrayContaining(["/", "/for-vendors", "/s/", "/vendor/privacy", "/vendor/terms"]));
    expect(disallow).not.toContain("/s/");
    expect(disallow).toEqual(
      expect.arrayContaining([
        "/api/",
        "/app/",
        "/vendor/",
        "/dashboard/",
        "/auth/",
        "/j/",
        "/kiosk/",
        "/share-target",
        "/preview-check",
      ])
    );
  });

  it("sitemap includes static public pages + active shops and uses fixed dates", async () => {
    mockGetActivePublicShopEntries.mockResolvedValue([
      { id: SHOP_UUID, lastModified: "2026-12-01T10:00:00.000Z" },
    ]);

    const entries = await sitemap();
    const urls = entries.map((e) => e.url);

    expect(urls).toEqual(
      expect.arrayContaining([
        "https://www.himmer.in",
        "https://www.himmer.in/for-vendors",
        "https://www.himmer.in/login",
        "https://www.himmer.in/support",
        "https://www.himmer.in/privacy",
        "https://www.himmer.in/terms",
        "https://www.himmer.in/refund",
        "https://www.himmer.in/vendor/privacy",
        "https://www.himmer.in/vendor/terms",
        `https://www.himmer.in/s/${SHOP_UUID}`,
      ])
    );

    for (const url of urls) {
      expect(url).not.toMatch(/\/(app|dashboard|api|j|kiosk|preview-check)(\/|$)/);
    }
    for (const entry of entries) {
      expect(entry.lastModified).toBeInstanceOf(Date);
    }
  });
});

describe("SEO: JSON-LD schemas & escaping", () => {
  it("escapes < as \\u003c and remains valid JSON", () => {
    const payload = {
      "@context": "https://schema.org",
      "@type": "WebPage",
      name: "Test </script><script>alert(1)</script>",
    };
    const serialized = serializeJsonLd(payload);
    expect(serialized).not.toContain("<");
    expect(serialized).toContain("\\u003c");
    expect(JSON.parse(serialized)).toEqual(payload);
  });

  it("all page schemas parse cleanly and contain required fields without SearchAction or LocalBusiness", () => {
    const org = JSON.parse(serializeJsonLd(orgSchema()));
    expect(org["@type"]).toBe("Organization");
    expect(org.url).toBe("https://www.himmer.in");

    const site = JSON.parse(serializeJsonLd(websiteSchema()));
    expect(site["@type"]).toBe("WebSite");
    expect(site.potentialAction).toBeUndefined();

    const home = JSON.parse(serializeJsonLd(homeJsonLd()));
    const homeTypes = home["@graph"].map((n: { "@type": string }) => n["@type"]);
    expect(homeTypes).toEqual(expect.arrayContaining(["WebApplication", "VideoObject", "FAQPage"]));

    const vendors = JSON.parse(serializeJsonLd(forVendorsJsonLd("Title", "Desc")));
    const vendorTypes = vendors["@graph"].map((n: { "@type": string }) => n["@type"]);
    expect(vendorTypes).toEqual(
      expect.arrayContaining(["WebPage", "BreadcrumbList", "SoftwareApplication", "HowTo", "FAQPage"])
    );

    const support = JSON.parse(serializeJsonLd(supportJsonLd()));
    const supportTypes = support["@graph"].map((n: { "@type": string }) => n["@type"]);
    expect(supportTypes).toEqual(expect.arrayContaining(["WebPage", "BreadcrumbList", "FAQPage"]));

    const crumbs = JSON.parse(
      serializeJsonLd(breadcrumbSchema([{ name: "Home", url: "https://www.himmer.in" }]))
    );
    expect(crumbs["@type"]).toBe("BreadcrumbList");
    expect(crumbs.itemListElement).toHaveLength(1);

    const shopPage = JSON.parse(
      serializeJsonLd(shopWebPageSchema({ id: SHOP_UUID, name: "Campus Xerox", location: "Yavatmal" }))
    );
    expect(shopPage["@type"]).toBe("WebPage");
    expect(shopPage.aggregateRating).toBeUndefined();
  });
});

describe("SEO: Public page metadata & canonical isolation", () => {
  it("root layout does not leak canonical '/' to child pages", () => {
    expect(rootMetadata.alternates?.canonical).toBeUndefined();
    expect(rootMetadata.metadataBase?.toString()).toBe("https://www.himmer.in/");
  });

  it("every public page has unique canonical, OG image, en_IN locale, and summary_large_image twitter card", () => {
    const pages = [
      { name: "home", meta: homeMetadata, expectedCanonical: "/" },
      { name: "for-vendors", meta: vendorsMetadata, expectedCanonical: "/for-vendors" },
      { name: "support", meta: supportMetadata, expectedCanonical: "/support" },
      { name: "privacy", meta: privacyMetadata, expectedCanonical: "/privacy" },
      { name: "terms", meta: termsMetadata, expectedCanonical: "/terms" },
      { name: "refund", meta: refundMetadata, expectedCanonical: "/refund" },
      { name: "vendor/privacy", meta: vendorPrivacyMetadata, expectedCanonical: "/vendor/privacy" },
      { name: "vendor/terms", meta: vendorTermsMetadata, expectedCanonical: "/vendor/terms" },
    ];

    for (const { meta, expectedCanonical } of pages) {
      expect(meta.alternates?.canonical).toBe(expectedCanonical);
      expect(meta.openGraph?.locale).toBe("en_IN");
      expect(meta.openGraph?.siteName).toBe("HIMMER");
      expect(meta.openGraph?.images).toBeTruthy();
      expect((meta.twitter as { card?: string } | undefined)?.card).toBe("summary_large_image");
      expect((meta.twitter as { images?: unknown } | undefined)?.images).toBeTruthy();
    }

    expect(notFoundMetadata.robots).toEqual({ index: false, follow: false });
    expect(previewCheckMetadata.robots).toEqual({ index: false, follow: false });
  });
});

describe("Share links: /s/[shopId] metadata & OG images", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns complete absolute metadata for an active shop", async () => {
    mockGetPublicShop.mockResolvedValue({
      id: SHOP_UUID,
      name: "Kaka Xerox",
      location: "Yavatmal",
      latitude: 20.3888,
      longitude: 78.1204,
      virtualMode: false,
      cashPaymentsEnabled: true,
      onlinePaymentsEnabled: true,
      pricing: {
        bwPagePaise: 200,
        colorPagePaise: 1000,
        a3Multiplier: 2,
        duplexFactor: 1,
        minChargePaise: 300,
      },
      printer: {
        online: true,
        mode: "real",
        colorEnabled: true,
        duplexEnabled: true,
      },
    });

    const meta = await generateShopMetadata({ params: Promise.resolve({ shopId: SHOP_UUID }) });

    expect(meta.title).toEqual({ absolute: "Print at Kaka Xerox, Yavatmal | HIMMER" });
    expect(meta.description).toContain("Kaka Xerox");
    expect(meta.description).toContain("₹2/page");
    expect(meta.alternates?.canonical).toBe(`https://www.himmer.in/s/${SHOP_UUID}`);
    expect(meta.robots).toEqual({ index: true, follow: true });

    const ogImages = Array.isArray(meta.openGraph?.images) ? meta.openGraph?.images : [];
    expect(ogImages.length).toBeGreaterThan(0);
    const firstImg = ogImages[0] as { url: string; width?: number; height?: number };
    expect(firstImg.url).toBe(`https://www.himmer.in/s/${SHOP_UUID}/opengraph-image`);
    expect(firstImg.width).toBe(1200);
    expect(firstImg.height).toBe(630);
    expect((meta.twitter as { card?: string }).card).toBe("summary_large_image");
    expect((meta.twitter as { images?: string[] }).images?.[0]).toBe(
      `https://www.himmer.in/s/${SHOP_UUID}/opengraph-image`
    );
  });

  it("marks virtual/test shops and missing shops as noindex", async () => {
    mockGetPublicShop.mockResolvedValueOnce({
      id: SHOP_UUID,
      name: "Pilot Demo",
      location: "Campus Gate",
      latitude: null,
      longitude: null,
      virtualMode: true,
      cashPaymentsEnabled: false,
      onlinePaymentsEnabled: true,
      pricing: null,
      printer: { online: true, mode: "test", colorEnabled: true, duplexEnabled: true },
    });
    const virtualMeta = await generateShopMetadata({ params: Promise.resolve({ shopId: SHOP_UUID }) });
    expect(virtualMeta.robots).toEqual({ index: false, follow: false });

    mockGetPublicShop.mockResolvedValueOnce(null);
    const missingMeta = await generateShopMetadata({ params: Promise.resolve({ shopId: SHOP_UUID }) });
    expect(missingMeta.robots).toEqual({ index: false, follow: false });
  });

  it("renders brand and shop OG PNG images under 300KB without network font fetches", async () => {
    mockGetPublicShop.mockResolvedValue({
      id: SHOP_UUID,
      name: "Kaka Xerox",
      location: "Yavatmal",
      latitude: null,
      longitude: null,
      virtualMode: false,
      cashPaymentsEnabled: true,
      onlinePaymentsEnabled: true,
      pricing: {
        bwPagePaise: 200,
        colorPagePaise: 1000,
        a3Multiplier: 2,
        duplexFactor: 1,
        minChargePaise: 300,
      },
      printer: { online: true, mode: "real", colorEnabled: true, duplexEnabled: true },
    });

    for (const res of [
      await RootOgImage(),
      await VendorsOgImage(),
      await ShopOgImage({ params: Promise.resolve({ shopId: SHOP_UUID }) }),
    ]) {
      expect(res.headers.get("content-type")).toContain("image/png");
      const bytes = new Uint8Array(await res.arrayBuffer());
      expect(bytes.byteLength).toBeGreaterThan(1000);
      expect(bytes.byteLength).toBeLessThan(300 * 1024);
    }
  });

  it("exports ISR static config on /s/[shopId] and its opengraph-image and returns 404 via notFound() when missing", async () => {
    expect(shopPageRevalidate).toBe(60);
    expect(shopPageDynamicParams).toBe(true);
    expect(await generateShopStaticParams()).toEqual([]);

    expect(shopOgRevalidate).toBe(60);
    expect(await generateShopOgStaticParams()).toEqual([]);

    mockGetPublicShop.mockResolvedValueOnce(null);
    await expect(
      ShopSharePage({ params: Promise.resolve({ shopId: SHOP_UUID }) })
    ).rejects.toThrow();

    mockGetPublicShop.mockResolvedValueOnce(null);
    const fallbackOg = await ShopOgImage({ params: Promise.resolve({ shopId: SHOP_UUID }) });
    expect(fallbackOg.headers.get("content-type")).toContain("image/png");
    expect(fallbackOg.headers.get("cache-control")).toContain("max-age=60");

    mockGetPublicShop.mockResolvedValueOnce({
      id: SHOP_UUID,
      name: "Kaka Xerox",
      location: "Yavatmal",
      latitude: null,
      longitude: null,
      virtualMode: false,
      cashPaymentsEnabled: true,
      onlinePaymentsEnabled: true,
      pricing: null,
      printer: { online: true, mode: "real", colorEnabled: true, duplexEnabled: true },
    });
    const activeOg = await ShopOgImage({ params: Promise.resolve({ shopId: SHOP_UUID }) });
    expect(activeOg.headers.get("cache-control")).toContain("max-age=60");
  });
});

describe("Vendor legal rewrites & static isolation", () => {
  it("rewrites /vendor/privacy and /vendor/terms to static /legal pages without redirects", async () => {
    expect(typeof nextConfig.rewrites).toBe("function");
    expect(nextConfig.redirects).toBeUndefined();
    const rewrites = await nextConfig.rewrites!();
    expect(rewrites).toEqual(
      expect.arrayContaining([
        { source: "/vendor/privacy", destination: "/legal/vendor-privacy" },
        { source: "/vendor/terms", destination: "/legal/vendor-terms" },
      ])
    );

    const appDir = path.resolve(__dirname, "..", "app");
    expect(fs.existsSync(path.join(appDir, "vendor", "privacy", "page.tsx"))).toBe(false);
    expect(fs.existsSync(path.join(appDir, "vendor", "terms", "page.tsx"))).toBe(false);

    for (const slug of ["vendor-privacy", "vendor-terms"]) {
      const src = fs.readFileSync(path.join(appDir, "legal", slug, "page.tsx"), "utf8");
      expect(src).not.toMatch(/from\s+["']next\/headers["']/);
    }
  });
});

describe("PWA & Trust files: manifest.json and security.txt", () => {
  it("manifest.json includes PNG maskable icons and security.txt exists", () => {
    const pub = path.resolve(__dirname, "..", "public");
    const manifest = JSON.parse(fs.readFileSync(path.join(pub, "manifest.json"), "utf8"));
    const maskablePng = manifest.icons.filter(
      (i: { type?: string; purpose?: string }) => i.type === "image/png" && i.purpose === "maskable"
    );
    expect(maskablePng.length).toBeGreaterThanOrEqual(2);
    for (const icon of maskablePng) {
      expect(fs.existsSync(path.join(pub, icon.src.replace(/^\//, "")))).toBe(true);
    }

    const secTxt = fs.readFileSync(path.join(pub, ".well-known", "security.txt"), "utf8");
    expect(secTxt).toContain("Contact:");
    expect(secTxt).toContain("Expires:");
  });
});
