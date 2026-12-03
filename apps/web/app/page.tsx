import type { Metadata } from "next";
import "./home.css";
import { Homepage } from "@/components/marketing/Homepage";
import { JsonLd } from "@/components/seo/JsonLd";
import { getSchemaSiteUrl, homeJsonLd } from "@/components/seo/schemas";

const siteUrl = getSchemaSiteUrl();
const title = "HIMMER — Printing, made effortless.";
const description =
  "Print documents from your phone at a local shop. Choose your options, see the price and pay via UPI. HIMMER makes everyday printing simpler.";

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  keywords: [
    "HIMMER",
    "print from phone",
    "QR code printing",
    "UPI document printing",
    "xerox near me",
    "print near me",
    "online printout India",
    "Yavatmal printing",
    "print shop software India",
  ],
  alternates: { canonical: "/" },
  openGraph: {
    title,
    description: "From your phone. To the page. Just like that.",
    url: siteUrl,
    siteName: "HIMMER",
    locale: "en_IN",
    type: "website",
    images: [
      {
        url: "/opengraph-image",
        width: 1200,
        height: 630,
        alt: "HIMMER — From your phone. To the page.",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title,
    description: "From your phone. To the page. Just like that.",
    images: ["/opengraph-image"],
  },
};

export default function LandingPage() {
  return (
    <>
      <JsonLd schema={homeJsonLd()} />
      <Homepage />
    </>
  );
}
