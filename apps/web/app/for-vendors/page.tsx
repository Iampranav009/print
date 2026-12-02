import type { Metadata } from "next";
import { VendorHomepage } from "@/components/marketing/VendorHomepage";
import { vendorFaqs } from "@/components/marketing/faq-data";

const siteUrl = process.env.NEXT_PUBLIC_APP_URL || "https://www.himmer.in";
const title = "Print Shop Software for Xerox & Print Shops in India";
const description =
  "Turn your existing PC and printer into a self-serve print point. Customers upload and pay by UPI before printing. No new hardware, no subscription, no payment disputes. Free to join.";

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
    images: [{ url: "/images/brand/himmer-print-flow.png", width: 1344, height: 768, alt: "A phone scanning a shop QR code next to a printer" }],
  },
  twitter: { card: "summary_large_image", title: `${title} | HIMMER`, description, images: ["/images/brand/himmer-print-flow.png"] },
};

export default function ForVendorsPage() {
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        "@id": `${siteUrl}/for-vendors#webpage`,
        url: `${siteUrl}/for-vendors`,
        name: title,
        description,
        inLanguage: "en-IN",
        isPartOf: { "@type": "WebSite", name: "HIMMER", url: siteUrl },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: siteUrl },
          { "@type": "ListItem", position: 2, name: "For print shops", item: `${siteUrl}/for-vendors` },
        ],
      },
      {
        "@type": "SoftwareApplication",
        name: "HIMMER Print Agent",
        applicationCategory: "BusinessApplication",
        operatingSystem: "Windows 10, Windows 11, Windows 7 SP1, Linux (Raspberry Pi)",
        description: "Connects a print shop's existing PC and printer to HIMMER so customers can upload documents, pay by UPI and print.",
        offers: { "@type": "Offer", price: "0", priceCurrency: "INR", description: "Free to join. 2% platform fee on online payments. No subscription." },
        publisher: { "@type": "Organization", name: "HIMMER", url: siteUrl },
      },
      {
        "@type": "HowTo",
        name: "How to connect your print shop to HIMMER",
        step: [
          "Tell us about your shop",
          "Sign in and add your shop and payout details",
          "Download the Print Agent",
          "Paste your one-time connection link",
          "Choose your printers and set your rates",
          "Print a test and go live",
        ].map((name, i) => ({ "@type": "HowToStep", position: i + 1, name })),
      },
      {
        "@type": "FAQPage",
        mainEntity: vendorFaqs.map(({ q, a }) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
      },
    ],
  };
  return <><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} /><VendorHomepage /></>;
}
