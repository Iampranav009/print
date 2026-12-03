import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader, SiteFooter } from "@/components/marketing/SiteChrome";

export const metadata: Metadata = {
  title: "Page not found",
  description: "The page you requested could not be found on HIMMER.",
  robots: { index: false, follow: false },
};

export default function NotFound() {
  return (
    <div className="hm-site" id="top">
      <SiteHeader />
      <main
        id="main-content"
        className="hm-wrap"
        style={{
          minHeight: "60vh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          padding: "5rem 1.5rem",
          textAlign: "center",
        }}
      >
        <p className="hm-eyebrow" style={{ marginBottom: "1rem" }}>
          <span aria-hidden="true" />
          404
        </p>
        <h1 style={{ fontSize: "clamp(2rem, 5vw, 3rem)", marginBottom: "1rem" }}>Page not found</h1>
        <p style={{ color: "var(--hm-muted, #5b6961)", maxWidth: 420, marginBottom: "2rem" }}>
          The page or print shop link you opened does not exist or is no longer active.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Link href="/" className="hm-button">
            Go home
          </Link>
          <Link href="/app/print" className="hm-text-link">
            Print a document
          </Link>
          <Link href="/for-vendors" className="hm-text-link">
            For print shops
          </Link>
          <Link href="/support" className="hm-text-link">
            Help centre
          </Link>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
