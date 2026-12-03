import Link from "next/link";
import { SiteHeader, SiteFooter } from "@/components/marketing/SiteChrome";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { JsonLd } from "@/components/seo/JsonLd";
import { breadcrumbSchema, getSchemaSiteUrl } from "@/components/seo/schemas";
import type { Metadata } from "next";

const siteUrl = getSchemaSiteUrl();

export const metadata: Metadata = {
  title: "Partner Agreement",
  description:
    "Terms for print shops partnering with HIMMER: free onboarding, 7-day trial and subscription plans, payout requests, refunds, Print Agent licence and acceptable use.",
  robots: { index: true, follow: true },
  alternates: { canonical: "/vendor/terms" },
  openGraph: {
    title: "Partner Agreement — HIMMER",
    description:
      "Terms for print shop partners on HIMMER: onboarding, fees, payout terms, software licence, and acceptable use.",
    url: "/vendor/terms",
    siteName: "HIMMER",
    locale: "en_IN",
    type: "website",
    images: [{ url: "/for-vendors/opengraph-image", width: 1200, height: 630, alt: "HIMMER Partner Agreement" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Partner Agreement — HIMMER",
    description:
      "Terms for print shop partners on HIMMER: onboarding, fees, payout terms, software licence, and acceptable use.",
    images: ["/for-vendors/opengraph-image"],
  },
};

export default function VendorTermsPage() {
  return (
    <div className="hm-site" id="top">
      <JsonLd
        schema={breadcrumbSchema([
          { name: "Home", url: siteUrl },
          { name: "For print shops", url: `${siteUrl}/for-vendors` },
          { name: "Partner Agreement", url: `${siteUrl}/vendor/terms` },
        ])}
      />
      <SiteHeader />
      <Breadcrumbs
        crumbs={[
          { label: "Home", href: "/" },
          { label: "For print shops", href: "/for-vendors" },
          { label: "Partner Agreement" },
        ]}
      />
      <main
        id="main-content"
        className="hm-wrap hm-prose"
        style={{ maxWidth: 720, padding: "3rem 1.5rem 5rem" }}
      >
        <p className="hm-eyebrow">
          <span aria-hidden="true" />
          LEGAL · PARTNERS
        </p>
        <h1 style={{ marginBottom: "0.5rem" }}>Partner Agreement</h1>
        <p style={{ color: "var(--hm-muted, #888)", marginBottom: "2.5rem" }}>
          Last updated: 2 December 2026
        </p>

        <section style={{ marginBottom: "2rem" }}>
          <h2>Who this agreement is for</h2>
          <p>
            This agreement applies to any individual or business (&quot;Partner&quot;, &quot;you&quot;) that registers a print shop on the
            HIMMER platform, installs the HIMMER Print Agent, or uses the HIMMER Partner Portal. If you are a customer
            using HIMMER to print documents, see our <Link href="/terms">Customer Terms</Link>.
          </p>
          <p>
            By registering as a partner you agree to these terms. If you do not agree, do not register.
          </p>
        </section>

        <section style={{ marginBottom: "2rem" }}>
          <h2>What HIMMER provides</h2>
          <ul>
            <li>A cloud-based platform for receiving, queuing, and managing print orders from customers.</li>
            <li>The HIMMER Print Agent software for Windows PCs and Raspberry Pi, which connects your printer to the platform.</li>
            <li>A partner dashboard for configuring pricing, tracking orders, and monitoring payouts.</li>
            <li>Online payment collection via Cashfree Payments, with payouts of your available balance to your verified bank account or UPI ID when you request them.</li>
            <li>Automatic refunds to customers when a paid online job cannot be printed.</li>
          </ul>
        </section>

        <section style={{ marginBottom: "2rem" }}>
          <h2>Eligibility and onboarding</h2>
          <ul>
            <li>You must be at least 18 years old and legally authorised to operate a print shop business in India.</li>
            <li>You must provide accurate shop details, including name, location, and contact information.</li>
            <li>Onboarding is guided by the HIMMER team. Joining is free, there is no setup fee, and each new shop gets a 7-day free trial.</li>
            <li>You must provide valid bank or UPI details to receive payouts. Payouts are unavailable until HIMMER has verified those details.</li>
            <li>HIMMER may decline to onboard or may suspend a partner at any time if it determines that the shop is not operating legitimately.</li>
          </ul>
        </section>

        <section style={{ marginBottom: "2rem" }}>
          <h2>Pricing, plans and platform fee</h2>
          <ul>
            <li>You set your own per-page rates for B&W, colour, A3, and duplex prints from the partner dashboard.</li>
            <li>HIMMER currently charges <strong>no commission</strong> on payments collected through the platform. After the 7-day free trial, continued use requires a Plus plan (₹299 per 30 days, up to 2,000 paid print jobs per period) or a Pro plan (₹599 per 30 days, unlimited paid print jobs).</li>
            <li>Your payouts page shows the amount, any fee and the net amount before you submit a payout request.</li>
            <li>HIMMER may change plan prices or introduce a commission with at least 30 days&apos; notice by email.</li>
            <li>Prices displayed to customers are locked server-side based on your configured rates. You are responsible for ensuring your rates are correct and up to date.</li>
          </ul>
        </section>

        <section style={{ marginBottom: "2rem" }}>
          <h2>Payouts</h2>
          <ul>
            <li>Your available balance is the online amount collected for jobs that were paid and printed, minus any fee that applies, minus any payout you have already requested.</li>
            <li>You request a payout from your dashboard. Each request is reviewed by the HIMMER team and then paid to the bank account or UPI ID registered in your dashboard.</li>
            <li>Payouts unlock only after HIMMER has verified your bank or UPI details. HIMMER is not responsible for failed payouts caused by incorrect details you have provided.</li>
            <li>HIMMER may reject, withhold or delay a payout request if there is an open dispute, a suspected policy violation, or a pending refund that affects the balance.</li>
          </ul>
        </section>

        <section style={{ marginBottom: "2rem" }}>
          <h2>Cash orders</h2>
          <ul>
            <li>If a customer chooses to pay cash, you approve the order at the counter in the Print Agent and collect the cash yourself.</li>
            <li>Cash orders are not paid out through HIMMER and carry no platform fee.</li>
            <li>If a cash order cannot be printed, you are responsible for returning the customer&apos;s cash.</li>
          </ul>
        </section>

        <section style={{ marginBottom: "2rem" }}>
          <h2>Refunds to customers</h2>
          <ul>
            <li>If a paid online job cannot be completed because of a printer or system failure, HIMMER refunds the customer automatically through Cashfree.</li>
            <li>A paid online job that is not printed within 30 minutes (for example, because your printer or PC is offline) is cancelled and refunded.</li>
            <li>Refunded and failed jobs are not counted towards your available balance.</li>
          </ul>
        </section>

        <section style={{ marginBottom: "2rem" }}>
          <h2>Software licence</h2>
          <p>
            HIMMER grants you a non-exclusive, non-transferable, revocable licence to install and run the HIMMER Print
            Agent software on hardware at your registered shop location, solely for the purpose of receiving and
            processing print jobs through the HIMMER platform. You may not:
          </p>
          <ul>
            <li>Reverse engineer, decompile, or modify the agent software.</li>
            <li>Redistribute or resell the agent software.</li>
            <li>Use the agent to route print jobs outside the HIMMER platform.</li>
            <li>Install the agent on hardware you do not own or are not authorised to operate.</li>
          </ul>
          <p>
            This licence terminates automatically if your partner account is closed or suspended.
          </p>
        </section>

        <section style={{ marginBottom: "2rem" }}>
          <h2>Acceptable use</h2>
          <p>As a partner you agree not to:</p>
          <ul>
            <li>Print or assist in printing content that is illegal under Indian law.</li>
            <li>Manipulate job statuses or payment records to claim false payouts.</li>
            <li>Collect, store, or misuse customer documents or personal data beyond what is necessary to complete the print job.</li>
            <li>Use the platform to offer competing print-ordering services that bypass HIMMER&apos;s payment flow.</li>
          </ul>
          <p>
            Violations may result in immediate account suspension and forfeiture of pending payouts.
          </p>
        </section>

        <section style={{ marginBottom: "2rem" }}>
          <h2>Your responsibilities</h2>
          <ul>
            <li>Keep your printer, shop PC and the Print Agent online and running during your operating hours. The agent runs in the background and starts after sign-in.</li>
            <li>Use the one-time connection link only for your own shop. It works once and expires in 10 minutes.</li>
            <li>Maintain adequate paper and ink/toner to fulfil queued orders.</li>
            <li>Update your printer capabilities and pricing whenever they change.</li>
            <li>Keep your partner account credentials secure. You are responsible for all activity on your account.</li>
            <li>Notify HIMMER promptly if your shop permanently closes or you can no longer fulfil orders.</li>
          </ul>
        </section>

        <section style={{ marginBottom: "2rem" }}>
          <h2>Suspension and termination</h2>
          <ul>
            <li>You may close your partner account at any time by contacting <a href="mailto:partners@himmer.in">partners@himmer.in</a>.</li>
            <li>HIMMER may suspend or terminate your account for repeated policy violations, sustained printer downtime, unresolved customer complaints, or any activity that damages the platform&apos;s reputation.</li>
            <li>On termination, you may still request payout of your eligible available balance, which is reviewed as usual and is subject to any outstanding disputes or refunds.</li>
          </ul>
        </section>

        <section style={{ marginBottom: "2rem" }}>
          <h2>Limits of liability</h2>
          <p>
            HIMMER&apos;s liability to you is limited to the net platform fees paid by you in the three months preceding
            the event giving rise to the claim. HIMMER is not liable for indirect losses, lost profits, or business
            interruption. HIMMER does not guarantee any minimum number of jobs or revenue.
          </p>
        </section>

        <section style={{ marginBottom: "2rem" }}>
          <h2>Changes to this agreement</h2>
          <p>
            HIMMER may update these terms. We will notify you by email at least 30 days before material changes take
            effect. Continued use of the partner platform after the effective date constitutes acceptance of the updated
            terms.
          </p>
        </section>

        <section style={{ marginBottom: "2rem" }}>
          <h2>Governing law</h2>
          <p>
            This agreement is governed by the laws of India. Any disputes will be subject to the exclusive jurisdiction
            of courts in India.
          </p>
        </section>

        <section>
          <h2>Contact</h2>
          <p>
            Questions about this agreement? Email{" "}
            <a href="mailto:partners@himmer.in">partners@himmer.in</a>. For privacy-specific questions, see our{" "}
            <Link href="/vendor/privacy">Partner Privacy Policy</Link>.
          </p>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
