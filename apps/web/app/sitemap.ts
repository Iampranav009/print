import type { MetadataRoute } from "next";
import { getActivePublicShopEntries, getSiteUrl } from "@/lib/public-shop";

export const revalidate = 3600;

// Fixed dates: update when a page's content genuinely changes, so crawlers can trust <lastmod>.
const LAST_UPDATED = {
  home: new Date("2026-12-03"),
  vendors: new Date("2026-12-03"),
  legal: new Date("2026-12-02"),
  support: new Date("2026-12-03"),
  shopsFallback: new Date("2026-12-03"),
};

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = getSiteUrl();

  const staticEntries: MetadataRoute.Sitemap = [
    { url: baseUrl, lastModified: LAST_UPDATED.home, changeFrequency: "weekly", priority: 1.0 },
    { url: `${baseUrl}/for-vendors`, lastModified: LAST_UPDATED.vendors, changeFrequency: "weekly", priority: 0.9 },
    { url: `${baseUrl}/login`, lastModified: LAST_UPDATED.home, changeFrequency: "monthly", priority: 0.5 },
    { url: `${baseUrl}/support`, lastModified: LAST_UPDATED.support, changeFrequency: "monthly", priority: 0.7 },
    { url: `${baseUrl}/privacy`, lastModified: LAST_UPDATED.legal, changeFrequency: "yearly", priority: 0.3 },
    { url: `${baseUrl}/terms`, lastModified: LAST_UPDATED.legal, changeFrequency: "yearly", priority: 0.3 },
    { url: `${baseUrl}/refund`, lastModified: LAST_UPDATED.legal, changeFrequency: "yearly", priority: 0.3 },
    { url: `${baseUrl}/vendor/privacy`, lastModified: LAST_UPDATED.legal, changeFrequency: "yearly", priority: 0.3 },
    { url: `${baseUrl}/vendor/terms`, lastModified: LAST_UPDATED.legal, changeFrequency: "yearly", priority: 0.3 },
  ];

  const activeShops = await getActivePublicShopEntries(5000);
  const shopEntries: MetadataRoute.Sitemap = activeShops.map((shop) => ({
    url: `${baseUrl}/s/${shop.id}`,
    lastModified: shop.lastModified ? new Date(shop.lastModified) : LAST_UPDATED.shopsFallback,
    changeFrequency: "weekly",
    priority: 0.8,
  }));

  return [...staticEntries, ...shopEntries];
}
