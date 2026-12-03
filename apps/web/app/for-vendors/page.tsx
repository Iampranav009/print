import type { Metadata } from "next";
import "../home.css";
import "../partner.css";
import { VendorHomepage } from "@/components/marketing/VendorHomepage";
import { JsonLd } from "@/components/seo/JsonLd";
import { forVendorsJsonLd } from "@/components/seo/schemas";

const title = "Print Shop Software for Xerox & Print Shops in India";
const description =
  "Turn your existing PC and printer into a self-serve print point. Customers upload and pay by UPI before printing. No new hardware, no commission, no payment disputes. Start with a 7-day free trial.";

export const metadata: Metadata = {
  title,
  description,
  keywords: [
    "print shop software India",
    "xerox shop software",
    "photocopy shop software",
    "cyber cafe printing software",
    "online printing for print shops",
    "UPI payment print shop",
    "print shop QR code ordering",
    "self-serve printing for shops",
    "print shop management software",
    "xerox shop online orders",
    "print agent software",
    "partner with HIMMER",
  ],
  alternates: { canonical: "/for-vendors" },
  openGraph: {
    title: `${title} | HIMMER`,
    description,
    url: "/for-vendors",
    siteName: "HIMMER",
    locale: "en_IN",
    type: "website",
    images: [
      {
        url: "/for-vendors/opengraph-image",
        width: 1200,
        height: 630,
        alt: "HIMMER for Print Shops — Your counter. Your printer. Always open.",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: `${title} | HIMMER`,
    description,
    images: ["/for-vendors/opengraph-image"],
  },
};

export default function ForVendorsPage() {
  return (
    <>
      <JsonLd schema={forVendorsJsonLd(title, description)} />
      <VendorHomepage />
    </>
  );
}
