import type { Metadata } from "next";
import { Homepage } from "@/components/marketing/Homepage";
import { printFaqs } from "@/components/marketing/faq-data";

const siteUrl = process.env.NEXT_PUBLIC_APP_URL || "https://www.himmer.in";
export const metadata: Metadata = {
  title: { absolute: "HIMMER — Printing, made effortless." },
  description: "Print documents from your phone at a local shop. Choose your options, see the price and pay via UPI. HIMMER makes everyday printing simpler.",
  keywords: ["HIMMER", "print from phone", "QR code printing", "UPI document printing", "xerox near me", "print near me", "online printout India", "Yavatmal printing", "print shop software India"],
  alternates: { canonical: "/" },
  openGraph: { title: "HIMMER — Printing, made effortless.", description: "From your phone. To the page. Just like that.", url: siteUrl, type: "website", images: [{url: "/images/brand/himmer-print-flow.png", width: 1344, height: 768, alt: "Phone-to-paper printing with HIMMER"}] },
  twitter: {card: "summary_large_image", title: "HIMMER — Printing, made effortless.", images: ["/images/brand/himmer-print-flow.png"]},
};

export default function LandingPage() {
  const jsonLd = {"@context": "https://schema.org", "@graph": [
    {"@type": "VideoObject", name: "HIMMER launch film: print from your phone", description: "How HIMMER works: scan a shop QR code, upload your document, pay by UPI and collect your print.", thumbnailUrl: `${siteUrl}/videos/himmer-launch-film-poster.jpg`, contentUrl: `${siteUrl}/videos/himmer-launch-film.mp4`, uploadDate: "2026-11-18", duration: "PT1M32S", inLanguage: "en-IN"},
    {"@type": "FAQPage", mainEntity: printFaqs.map(({q,a}) => ({"@type": "Question", name: q, acceptedAnswer: {"@type": "Answer", text: a}}))},
  ]};
  return <><script type="application/ld+json" dangerouslySetInnerHTML={{__html: JSON.stringify(jsonLd).replace(/</g, "\\u003c")}}/><Homepage /></>;
}
