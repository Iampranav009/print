import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { SiteHeader, SiteFooter } from "@/components/marketing/SiteChrome";
import { printFaqs, vendorFaqs } from "@/components/marketing/faq-data";

export const metadata: Metadata = {
  title: "Help Centre: printing, refunds and shop setup",
  description: "Answers about printing with HIMMER, payments and refunds, and how print shops connect, set rates and get paid.",
  alternates: { canonical: "/support" },
  openGraph: { title: "HIMMER Help Centre", description: "Answers for customers and print shop partners.", url: "/support", siteName: "HIMMER", type: "website" },
};
export default function SupportPage() {
  const jsonLd = { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: [...printFaqs, ...vendorFaqs].map(({ q, a }) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) };
  return <><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} /><div className="hm-site" id="top"><SiteHeader/><main id="main-content" className="hm-wrap hm-support"><p className="hm-eyebrow">HIMMER HELP CENTRE</p><h1>A hand with<br />your next print.</h1><p className="hm-lead">Start with the answers below. For an order already in progress, your print history is the best place to check its latest status.</p><div className="hm-actions"><Link href="/app/history" className="hm-button">Check my print order →</Link><a href="mailto:support@himmer.in" className="hm-text-link">Email support@himmer.in ↗</a></div><section id="printing" className="hm-faq-list" aria-label="Printing questions">{printFaqs.map(({q,a}) => <details key={q}><summary>{q}<span aria-hidden="true">+</span></summary><p>{a}</p></details>)}<details><summary>What should I include when asking for help?<span aria-hidden="true">+</span></summary><p>Share the shop name, approximate order time and the status shown in your print history. Do not send your document, password, release code or payment credentials.</p></details></section><section id="print-shops" className="hm-faq-list" aria-label="Print shop questions"><p className="hm-eyebrow" style={{marginTop:56}}>FOR PRINT SHOPS</p><h2>Connecting and running<br />your shop.</h2>{vendorFaqs.map(({q,a}) => <details key={q}><summary>{q}<span aria-hidden="true">+</span></summary><p>{a}</p></details>)}<div className="hm-actions"><Link href="/for-vendors" className="hm-button">See how shops join <ArrowUpRight size={18}/></Link><a href="mailto:partners@himmer.in" className="hm-text-link">Email partners@himmer.in ↗</a></div></section></main><SiteFooter/></div></>;
}
