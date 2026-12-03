import type { Metadata } from "next";
import Script from "next/script";

export const metadata: Metadata = {
  title: "Plan",
  robots: { index: false, follow: false },
};

// The Cashfree SDK loads only for /vendor/plans, never for the rest of the vendor portal.
export default function VendorPlansLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Script src="https://sdk.cashfree.com/js/v3/cashfree.js" strategy="afterInteractive" />
      {children}
    </>
  );
}
