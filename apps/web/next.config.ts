import type { NextConfig } from "next";

// Report-only for now (nothing is blocked; violations show in the browser
// console). To enforce: rename the "Content-Security-Policy-Report-Only" header
// below to "Content-Security-Policy" and merge in `frame-ancestors 'none'`
// (already enforced separately; it is kept in the policy below). Follow-up:
// replace 'unsafe-inline' in script-src with per-request nonces from proxy.ts.
const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self' https://payments.cashfree.com https://payments-test.cashfree.com",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://sdk.cashfree.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.tile.openstreetmap.org https://tile.openstreetmap.org",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://api.cashfree.com https://sandbox.cashfree.com https://sdk.cashfree.com https://vitals.vercel-insights.com",
  "frame-src 'self' https://sdk.cashfree.com https://payments.cashfree.com https://payments-test.cashfree.com https://www.openstreetmap.org",
].join("; ");

const nextConfig: NextConfig = {
  compress: true,
  poweredByHeader: false,
  reactStrictMode: true,
  productionBrowserSourceMaps: false,
  images: {
    formats: ["image/avif", "image/webp"],
  },
  experimental: {
    optimizePackageImports: ["lucide-react", "leaflet"],
  },
  async rewrites() {
    return [
      {
        source: "/vendor/privacy",
        destination: "/legal/vendor-privacy",
      },
      {
        source: "/vendor/terms",
        destination: "/legal/vendor-terms",
      },
    ];
  },
  ...(process.env.NODE_ENV === "development"
    ? {
        allowedDevOrigins: [
          "10.224.2.95",
          "192.168.100.199",
          "localhost",
          "127.0.0.1",
          "exfoliate-conceded-hankie.ngrok-free.app",
          "exfoliate-conceded-hankie.ngrok-free.dev",
          "*.ngrok-free.app",
          "*.ngrok.io",
        ],
      }
    : {}),
  async headers() {
    return [
      {
        source: "/:all*(svg|jpg|png|webp|avif|woff2|woff)",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        source: "/manifest.json",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=86400, stale-while-revalidate=604800",
          },
        ],
      },
      {
        source: "/:path*",
        headers: [
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(self), geolocation=(self), microphone=()",
          },
          {
            key: "Content-Security-Policy",
            value: "frame-ancestors 'none'",
          },
          {
            key: "Content-Security-Policy-Report-Only",
            value: CSP_REPORT_ONLY,
          },
        ],
      },
    ];
  },
};

export default nextConfig;
