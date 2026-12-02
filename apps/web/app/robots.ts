import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || "https://www.himmer.in";

  return {
    rules: [
      {
        userAgent: "*",
        // Longest match wins, so the public partner legal pages stay crawlable
        // while the rest of /vendor/ (dashboard, onboarding) stays private.
        allow: ["/", "/for-vendors", "/vendor/privacy", "/vendor/terms"],
        disallow: [
          "/api/",
          "/agent/",
          "/admin/",
          "/vendor/",
          "/dashboard/",
          "/app/",
          "/auth/",
          "/j/",
          "/s/",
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
