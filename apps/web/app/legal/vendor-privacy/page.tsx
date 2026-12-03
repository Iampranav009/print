import Link from "next/link";
import { SiteHeader, SiteFooter } from "@/components/marketing/SiteChrome";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { JsonLd } from "@/components/seo/JsonLd";
import { breadcrumbSchema, getSchemaSiteUrl } from "@/components/seo/schemas";
import type { Metadata } from "next";

const siteUrl = getSchemaSiteUrl();

export const metadata: Metadata = {
  title: "Partner Privacy Policy",
  description:
    "How HIMMER collects, uses and protects print shop partner data: account and shop details, bank or UPI payout details, Print Agent status and payout records.",
  robots: { index: true, follow: true },
  alternates: { canonical: "/vendor/privacy" },
  openGraph: {
    title: "Partner Privacy Policy — HIMMER",
    description:
      "How HIMMER handles print shop partner data: account details, bank information, agent telemetry, and transaction records.",
    url: "/vendor/privacy",
    siteName: "HIMMER",
    locale: "en_IN",
    type: "website",
    images: [{ url: "/for-vendors/opengraph-image", width: 1200, height: 630, alt: "HIMMER Partner Privacy Policy" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Partner Privacy Policy — HIMMER",
    description:
      "How HIMMER handles print shop partner data: account details, bank information, agent telemetry, and transaction records.",
    images: ["/for-vendors/opengraph-image"],
  },
};

export default function VendorPrivacyPage() {
  return (
    <div className="hm-site" id="top">
      <JsonLd
        schema={breadcrumbSchema([
          { name: "Home", url: siteUrl },
          { name: "For print shops", url: `${siteUrl}/for-vendors` },
          { name: "Partner Privacy Policy", url: `${siteUrl}/vendor/privacy` },
        ])}
      />
      <SiteHeader />
      <Breadcrumbs
        crumbs={[
          { label: "Home", href: "/" },
          { label: "For print shops", href: "/for-vendors" },
          { label: "Partner Privacy Policy" },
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
        <h1 style={{ marginBottom: "0.5rem" }}>Partner Privacy Policy</h1>
        <p style={{ color: "var(--hm-muted, #888)", marginBottom: "2.5rem" }}>
          Last updated: 2 December 2026
        </p>

        <section style={{ marginBottom: "2rem" }}>
          <h2>Who this policy is for</h2>
          <p>
            This policy applies to <strong>print shop partners</strong> (vendors) who have registered a shop on HIMMER,
            installed the HIMMER Print Agent, or are considering doing so. If you are a customer using HIMMER to print a
            document, see our <Link href="/privacy">Customer Privacy Policy</Link>.
          </p>
        </section>

        <section style={{ marginBottom: "2rem" }}>
          <h2>The short version</h2>
          <ul>
            <li>We store your account details, shop information, and bank/UPI details to run your partner account and pay you.</li>
            <li>The print agent sends periodic heartbeats and printer capability data to keep your shop online. It never sends document content to our servers.</li>
            <li>Transaction records are kept for accounting and dispute resolution. We never sell them.</li>
            <li>You can request deletion of your account and data at any time.</li>
          </ul>
        </section>

        <section style={{ marginBottom: "2rem" }}>
          <h2>What we collect from you</h2>
          <ul>
            <li>
              <strong>Account information:</strong> your name, email address, and phone number — used to sign you in,
              contact you, and identify your partner account.
            </li>
            <li>
              <strong>Shop details:</strong> shop name, address, geographic location (latitude/longitude), contact
              email and phone — used to list your shop on the HIMMER platform and route customer orders to you.
            </li>
            <li>
              <strong>Bank and UPI details:</strong> bank account holder name, account number, IFSC code, bank name,
              branch, and/or UPI ID — used solely to verify your account and pay out the balance you request. Our team
              reviews these details before payouts unlock. We do not store card numbers or payment PINs.
            </li>
            <li>
              <strong>Pricing configuration:</strong> your per-page rates for B&W, colour, A3, and duplex — used to
              compute locked prices for customers.
            </li>
          </ul>
        </section>

        <section style={{ marginBottom: "2rem" }}>
          <h2>What the print agent collects</h2>
          <p>The HIMMER Print Agent, installed on your shop PC, sends the following data to our servers:</p>
          <ul>
            <li>
              <strong>Heartbeat signals:</strong> a timestamp, agent version and printer online status, sent regularly
              to show that the agent is running. Used to show printer status in your dashboard.
            </li>
            <li>
              <strong>Printer capabilities:</strong> printer name, supported paper sizes, colour capability, and
              duplex support — sent once on pairing and updated when you reconfigure. Used to validate pricing and
              job compatibility.
            </li>
            <li>
              <strong>Job status updates:</strong> status transitions (dispatched → printing → printed / failed) and
              error messages if a job fails. Used to update job tracking for you and the customer.
            </li>
          </ul>
          <p>
            The agent <strong>does not</strong> send document content to our servers. Documents are downloaded
            directly from Supabase Storage using a short-lived signed URL and deleted from the agent&apos;s disk
            immediately after the OS spooler accepts them.
          </p>
        </section>

        <section style={{ marginBottom: "2rem" }}>
          <h2>Transaction and revenue data</h2>
          <ul>
            <li>We store a record of every job processed at your shop: job ID, page count, print settings, computed price, payment method, and status.</li>
            <li>These records are used to generate your dashboard analytics, calculate payouts, and handle customer refund disputes.</li>
            <li>We also store your payout requests: the amount, any platform fee, the net amount, the status and any notes from our team.</li>
            <li>Cash orders you approve in the agent are recorded so your dashboard totals are complete.</li>
            <li>Transaction records are retained for a minimum of 3 years to comply with applicable accounting and tax regulations in India.</li>
          </ul>
        </section>

        <section style={{ marginBottom: "2rem" }}>
          <h2>How we use your information</h2>
          <ul>
            <li>To create and maintain your partner account.</li>
            <li>To route print jobs to your shop and process associated payments.</li>
            <li>To review and pay the payouts you request to your bank or UPI.</li>
            <li>To provide customer support and resolve disputes.</li>
            <li>To send important operational notices (payout failures, agent update alerts, policy changes).</li>
            <li>To keep the platform secure and understand usage through privacy-friendly, cookie-free page statistics.</li>
            <li>We do not use your information for advertising or sell it to third parties.</li>
          </ul>
        </section>

        <section style={{ marginBottom: "2rem" }}>
          <h2>Who sees your information</h2>
          <ul>
            <li>
              <strong>Cashfree Payments</strong> processes customer payments and refunds on your behalf, and receives
              the details needed to complete transfers. See{" "}
              <a href="https://www.cashfree.com/privacypolicy/" target="_blank" rel="noopener noreferrer">
                Cashfree&apos;s Privacy Policy
              </a>
              .
            </li>
            <li>
              <strong>Supabase</strong> provides our database and storage infrastructure. Data is stored on
              Supabase&apos;s servers and subject to their data processing agreement.
            </li>
            <li>
              <strong>HIMMER admin team</strong> can access your shop and account information for support and
              onboarding. Access is limited to what is necessary for each task.
            </li>
            <li>No one else. We do not sell or rent partner data.</li>
          </ul>
        </section>

        <section style={{ marginBottom: "2rem" }}>
          <h2>Data security</h2>
          <ul>
            <li>Bank details are stored encrypted at rest in our database.</li>
            <li>All communication between the print agent and HIMMER servers uses TLS.</li>
            <li>Document download URLs expire within 5 minutes and are only accessible by the authenticated agent for your shop.</li>
            <li>Your partner dashboard is protected by Supabase Auth. We recommend using a strong, unique password.</li>
          </ul>
        </section>

        <section style={{ marginBottom: "2rem" }}>
          <h2>Your choices and rights</h2>
          <ul>
            <li>You can update your shop details, pricing, and contact information from your dashboard at any time.</li>
            <li>You can update your bank/UPI details from the Payouts section of your dashboard.</li>
            <li>
              To <strong>delete your partner account</strong> and associated data, email{" "}
              <a href="mailto:partners@himmer.in">partners@himmer.in</a>. We will process the request within 7
              business days. Transaction records required for accounting compliance may be retained as described above.
            </li>
          </ul>
        </section>

        <section style={{ marginBottom: "2rem" }}>
          <h2>Changes to this policy</h2>
          <p>
            We may update this policy. When we do, we update the date at the top. Continued use of the HIMMER
            partner platform after a change means you accept the updated policy. For significant changes, we will
            notify you by email.
          </p>
        </section>

        <section>
          <h2>Contact</h2>
          <p>
            Questions about this policy? Email{" "}
            <a href="mailto:privacy@himmer.in">privacy@himmer.in</a> or write to us at partners@himmer.in.
          </p>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
