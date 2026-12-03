import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowUpRight, FileText, IndianRupee, MapPin, Printer, QrCode, Wallet } from "lucide-react";
import { SiteHeader, SiteFooter } from "@/components/marketing/SiteChrome";
import { ShareButton } from "@/components/marketing/ShareButton";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { JsonLd } from "@/components/seo/JsonLd";
import { breadcrumbSchema, shopWebPageSchema } from "@/components/seo/schemas";
import {
  buildDirectionsUrl,
  formatPaiseToInr,
  getPublicShop,
  getSiteUrl,
} from "@/lib/public-shop";

export const revalidate = 60;
export const dynamicParams = true;

export async function generateStaticParams() {
  return [];
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ shopId: string }>;
}): Promise<Metadata> {
  const { shopId } = await params;
  const shop = await getPublicShop(shopId);

  if (!shop) {
    return {
      title: "Shop not found",
      robots: { index: false, follow: false },
    };
  }

  const siteUrl = getSiteUrl();
  const canonicalUrl = `${siteUrl}/s/${shop.id}`;
  const ogImageUrl = `${siteUrl}/s/${shop.id}/opengraph-image`;
  const areaPart = shop.location ? `, ${shop.location}` : "";
  const fullTitle = `Print at ${shop.name}${areaPart} | HIMMER`;

  const priceSummary = shop.pricing
    ? `B&W from ${formatPaiseToInr(shop.pricing.bwPagePaise)}/page${
        shop.printer.colorEnabled ? `, colour from ${formatPaiseToInr(shop.pricing.colorPagePaise)}/page` : ""
      }.`
    : "See exact per-page rates before you pay.";

  const description = `Print from your phone at ${shop.name}${
    shop.location ? ` in ${shop.location}` : ""
  }. ${priceSummary} Scan, upload, pay by UPI, and collect.`;

  return {
    metadataBase: new URL(siteUrl),
    title: { absolute: fullTitle },
    description,
    alternates: {
      canonical: canonicalUrl,
    },
    robots: shop.virtualMode
      ? { index: false, follow: false }
      : { index: true, follow: true },
    openGraph: {
      title: fullTitle,
      description,
      url: canonicalUrl,
      siteName: "HIMMER",
      locale: "en_IN",
      type: "website",
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: `Print from your phone at ${shop.name} via HIMMER`,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: fullTitle,
      description,
      images: [ogImageUrl],
    },
  };
}

const steps = [
  { icon: QrCode, title: "Open this shop", text: "You are already on the shop's page. No app install needed." },
  { icon: FileText, title: "Upload your file", text: "Pick a PDF, JPG or PNG and choose pages, copies and colour." },
  { icon: Wallet, title: "Pay by UPI", text: "See the exact locked price before paying." },
  { icon: Printer, title: "Collect your print", text: "Pick up your pages right at the shop counter." },
] as const;

export default async function ShopSharePage({
  params,
}: {
  params: Promise<{ shopId: string }>;
}) {
  const { shopId } = await params;
  const shop = await getPublicShop(shopId);

  if (!shop) {
    notFound();
  }

  const siteUrl = getSiteUrl();
  const shareUrl = `${siteUrl}/s/${shop.id}`;
  const directionsUrl = buildDirectionsUrl(shop);
  const printHref = `/app/print?shop=${encodeURIComponent(shop.id)}`;
  const shareText = `Print from your phone at ${shop.name} - scan, upload, pay by UPI, collect. ${shareUrl}`;

  const paymentMethods = [
    shop.onlinePaymentsEnabled ? "UPI" : null,
    shop.cashPaymentsEnabled ? "Cash at counter" : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const webPageSchema = shopWebPageSchema(shop);

  return (
    <div className="hm-site" id="top">
      <JsonLd schema={webPageSchema} />
      <JsonLd
        schema={breadcrumbSchema([
          { name: "Home", url: siteUrl },
          { name: `Print at ${shop.name}`, url: shareUrl },
        ])}
      />
      <SiteHeader />
      <Breadcrumbs crumbs={[{ label: "Home", href: "/" }, { label: shop.name }]} />

      <main id="main-content" className="hm-wrap" style={{ paddingBlock: "2.5rem 5rem" }}>
        <section className="rounded-[28px] border border-[#dce2d8] bg-[#fffefb] p-6 sm:p-10 shadow-[0_24px_60px_-34px_rgba(5,46,27,0.22)]">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <p className="hm-eyebrow" style={{ marginBottom: 0 }}>
              <span aria-hidden="true" />
              HIMMER PRINT POINT
            </p>
            <span
              className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-semibold ${
                shop.printer.online
                  ? "bg-[#e6faf1] text-[#052E1B] border border-[#b5e9cf]"
                  : "bg-[#fef3c7] text-[#92400e] border border-[#fde68a]"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  shop.printer.online ? "bg-[#00CE68]" : "bg-[#d97706]"
                }`}
                aria-hidden="true"
              />
              {shop.printer.online ? "Printer online · Ready" : "Printer offline right now"}
            </span>
          </div>

          <h1
            className="text-[#052E1B] font-bold tracking-[-0.045em] leading-[1.05]"
            style={{ fontSize: "clamp(2rem, 4.8vw, 3.35rem)" }}
          >
            Print at {shop.name}
          </h1>

          {shop.location && (
            <p className="mt-3 inline-flex items-center gap-2 text-base text-[#4d5d54]">
              <MapPin size={18} className="shrink-0 text-[#0a4a2c]" aria-hidden="true" />
              <span>{shop.location}</span>
            </p>
          )}

          <p className="mt-4 max-w-2xl text-base sm:text-lg leading-relaxed text-[#3d4d44]">
            Send documents straight from your phone. Upload your file, check the exact locked price, pay by UPI, and pick up your pages at the counter.
          </p>

          {shop.pricing && (
            <div className="mt-6 flex flex-wrap gap-3" aria-label="Public shop pricing">
              <div className="inline-flex items-center gap-2 rounded-2xl border border-[#dce2d8] bg-[#f8f8f2] px-4 py-2.5 text-sm font-semibold text-[#052E1B]">
                <IndianRupee size={15} aria-hidden="true" />
                <span>B&amp;W {formatPaiseToInr(shop.pricing.bwPagePaise)} / page</span>
              </div>
              {shop.printer.colorEnabled && (
                <div className="inline-flex items-center gap-2 rounded-2xl border border-[#dce2d8] bg-[#f8f8f2] px-4 py-2.5 text-sm font-semibold text-[#052E1B]">
                  <IndianRupee size={15} aria-hidden="true" />
                  <span>Colour {formatPaiseToInr(shop.pricing.colorPagePaise)} / page</span>
                </div>
              )}
              {shop.pricing.minChargePaise > 0 && (
                <div className="inline-flex items-center rounded-2xl border border-[#dce2d8] bg-[#f8f8f2] px-4 py-2.5 text-sm text-[#4d5d54]">
                  Min. order {formatPaiseToInr(shop.pricing.minChargePaise)}
                </div>
              )}
              {paymentMethods && (
                <div className="inline-flex items-center rounded-2xl border border-[#dce2d8] bg-[#f8f8f2] px-4 py-2.5 text-sm text-[#4d5d54]">
                  Accepts {paymentMethods}
                </div>
              )}
            </div>
          )}

          <div className="mt-8 flex flex-wrap items-center gap-3.5">
            <Link
              href={printHref}
              className="inline-flex items-center justify-center gap-3 min-h-[54px] px-7 py-3.5 rounded-full bg-[#052E1B] text-white font-semibold text-base shadow-[0_18px_38px_-14px_rgba(5,46,27,0.5)] hover:bg-[#0a4a2c] transition-colors"
            >
              <span>Print at {shop.name}</span>
              <ArrowUpRight size={18} aria-hidden="true" />
            </Link>

            {directionsUrl && (
              <a
                href={directionsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 min-h-[48px] px-5 py-3 rounded-full border border-[#c7d3c8] bg-white text-[#052E1B] font-semibold text-sm hover:border-[#052E1B] hover:bg-[#f1f6ef] transition-colors"
              >
                <MapPin size={16} aria-hidden="true" />
                <span>Get directions</span>
              </a>
            )}

            <ShareButton
              title={`Print at ${shop.name} — HIMMER`}
              text={shareText}
              url={shareUrl}
              label="Share shop"
            />
          </div>
        </section>

        <section className="mt-12" aria-labelledby="print-here-heading">
          <h2 id="print-here-heading" className="text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-[#052E1B]">
            How printing here works
          </h2>
          <ol className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4 list-none p-0 m-0">
            {steps.map(({ icon: Icon, title, text }, idx) => (
              <li
                key={title}
                className="rounded-3xl border border-[#dce2d8] bg-[#fffefb] p-6"
              >
                <div className="flex items-center justify-between mb-5">
                  <span className="inline-grid place-items-center w-11 h-11 rounded-2xl bg-[#052E1B] text-white">
                    <Icon size={20} aria-hidden="true" />
                  </span>
                  <span className="text-xs font-bold tracking-wider text-[#7f9587]">0{idx + 1}</span>
                </div>
                <h3 className="text-lg font-semibold text-[#052E1B]">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[#4d5d54]">{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section
          className="mt-12 rounded-3xl border border-[#dce2d8] bg-[#f4f7f0] p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-5"
          aria-labelledby="share-shop-heading"
        >
          <div>
            <h2 id="share-shop-heading" className="text-lg font-semibold text-[#052E1B]">
              Share this print shop
            </h2>
            <p className="mt-1 text-sm text-[#4d5d54]">
              Send this link in WhatsApp or Telegram so friends can print at {shop.name} without saving a number.
            </p>
            <p className="mt-2 text-xs font-mono text-[#052E1B] break-all">{shareUrl}</p>
          </div>
          <ShareButton
            title={`Print at ${shop.name} — HIMMER`}
            text={shareText}
            url={shareUrl}
            label="Copy or share link"
            variant="primary"
          />
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
