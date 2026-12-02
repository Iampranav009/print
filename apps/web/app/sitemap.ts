import type { MetadataRoute } from "next";

// Fixed dates: update when a page's content genuinely changes, so crawlers can trust <lastmod>.
const LAST_UPDATED = {
  home: new Date("2026-12-02"),
  vendors: new Date("2026-12-02"),
  legal: new Date("2026-12-02"),
  support: new Date("2026-12-02"),
};

export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || "https://www.himmer.in";

  return [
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
}
