import { printFaqs, vendorFaqs } from "@/components/marketing/faq-data";

export function getSchemaSiteUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || "https://www.himmer.in").replace(/\/+$/, "");
}

export function serializeJsonLd(schema: Record<string, unknown>): string {
  return JSON.stringify(schema).replace(/</g, "\\u003c");
}

export function orgSchema() {
  const siteUrl = getSchemaSiteUrl();
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: "HIMMER",
    url: siteUrl,
    logo: `${siteUrl}/favicon-512.png`,
    contactPoint: {
      "@type": "ContactPoint",
      email: "support@himmer.in",
      contactType: "customer support",
    },
    sameAs: [
      "https://instagram.com/himmer.in",
      "https://youtube.com/@himmer",
      "https://linkedin.com/company/himmer",
    ],
  };
}

export function websiteSchema() {
  const siteUrl = getSchemaSiteUrl();
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: "HIMMER",
    url: siteUrl,
    inLanguage: "en-IN",
  };
}

export function breadcrumbSchema(crumbs: { name: string; url: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((crumb, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: crumb.name,
      item: crumb.url,
    })),
  };
}

export function homeJsonLd() {
  const siteUrl = getSchemaSiteUrl();
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebApplication",
        name: "HIMMER",
        url: siteUrl,
        applicationCategory: "UtilitiesApplication",
        operatingSystem: "Any (Web browser, Android, iOS)",
        browserRequirements: "Requires a modern mobile or desktop web browser",
        description:
          "Print documents from your phone at a local shop. Scan the shop QR, upload a PDF or image, see the exact price, pay by UPI and collect.",
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "INR",
          description: "No app download or subscription. Customers pay only the shop's per-page print rate.",
        },
        publisher: { "@type": "Organization", name: "HIMMER", url: siteUrl },
      },
      {
        "@type": "VideoObject",
        name: "HIMMER launch film: print from your phone",
        description:
          "How HIMMER works: scan a shop QR code, upload your document, pay by UPI and collect your print.",
        thumbnailUrl: `${siteUrl}/videos/himmer-launch-film-poster.jpg`,
        contentUrl: `${siteUrl}/videos/himmer-launch-film.mp4`,
        uploadDate: "2026-11-18",
        duration: "PT1M32S",
        inLanguage: "en-IN",
      },
      {
        "@type": "FAQPage",
        mainEntity: printFaqs.map(({ q, a }) => ({
          "@type": "Question",
          name: q,
          acceptedAnswer: { "@type": "Answer", text: a },
        })),
      },
    ],
  };
}

export function forVendorsJsonLd(title: string, description: string) {
  const siteUrl = getSchemaSiteUrl();
  return {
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
        description:
          "Connects a print shop's existing PC and printer to HIMMER so customers can upload documents, pay by UPI and print.",
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "INR",
          description: "Free to join. 2% platform fee on online payments. No subscription.",
        },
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
        mainEntity: vendorFaqs.map(({ q, a }) => ({
          "@type": "Question",
          name: q,
          acceptedAnswer: { "@type": "Answer", text: a },
        })),
      },
    ],
  };
}

export function supportJsonLd() {
  const siteUrl = getSchemaSiteUrl();
  const supportHelpItem = {
    q: "What should I include when asking for help?",
    a: "Share the shop name, approximate order time and the status shown in your print history. Do not send your document, password, release code or payment credentials.",
  };

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        "@id": `${siteUrl}/support#webpage`,
        url: `${siteUrl}/support`,
        name: "HIMMER Help Centre",
        description:
          "Answers about printing with HIMMER, payments and refunds, and how print shops connect, set rates and get paid.",
        inLanguage: "en-IN",
        isPartOf: { "@type": "WebSite", name: "HIMMER", url: siteUrl },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: siteUrl },
          { "@type": "ListItem", position: 2, name: "Help Centre", item: `${siteUrl}/support` },
        ],
      },
      {
        "@type": "FAQPage",
        mainEntity: [...printFaqs, supportHelpItem, ...vendorFaqs].map(({ q, a }) => ({
          "@type": "Question",
          name: q,
          acceptedAnswer: { "@type": "Answer", text: a },
        })),
      },
    ],
  };
}

export function shopWebPageSchema(shop: { id: string; name: string; location: string | null }) {
  const siteUrl = getSchemaSiteUrl();
  const shareUrl = `${siteUrl}/s/${shop.id}`;
  return {
    "@context": "https://schema.org",
    "@type": "WebPage",
    "@id": `${shareUrl}#webpage`,
    url: shareUrl,
    name: `Print at ${shop.name}${shop.location ? `, ${shop.location}` : ""} | HIMMER`,
    description: `Upload documents from your phone, see the locked price, pay by UPI and collect at ${shop.name}.`,
    inLanguage: "en-IN",
    isPartOf: { "@type": "WebSite", name: "HIMMER", url: siteUrl },
    publisher: { "@type": "Organization", name: "HIMMER", url: siteUrl },
  };
}
