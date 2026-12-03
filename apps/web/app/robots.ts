import type { MetadataRoute } from "next";
import { getSiteUrl } from "@/lib/public-shop";

export default function robots(): MetadataRoute.Robots {
  const baseUrl = getSiteUrl();

  return {
    rules: [
      {
        userAgent: "*",
        // Longest match wins, so /vendor/privacy, /vendor/terms, and /s/ stay crawlable
        // while /vendor/ (dashboard, onboarding) and private app routes stay blocked.
        allow: ["/", "/for-vendors", "/s/", "/vendor/privacy", "/vendor/terms"],
        disallow: [
          "/api/",
          "/agent/",
          "/admin/",
          "/vendor/",
          "/dashboard/",
          "/app/",
          "/auth/",
          "/j/",
          "/kiosk/",
          "/share-target",
          "/preview-check",
        ],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
    host: baseUrl,
  };
}
