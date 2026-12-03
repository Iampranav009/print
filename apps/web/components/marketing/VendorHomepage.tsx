import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  Activity, ArrowRight, ArrowUpRight, Banknote, Check, CheckCircle2, Download, IndianRupee,
  Lock, MonitorCheck, Plus, Printer, QrCode, ShieldCheck, SlidersHorizontal, Trash2, Undo2, Wallet, Wifi, WifiOff,
} from "lucide-react";
import { SiteHeader, SiteFooter } from "./SiteChrome";
import { ShareButton } from "./ShareButton";
import WaitlistForm from "./WaitlistForm";
import { vendorFaqs } from "./faq-data";
import { EarningsCalculator, ProblemSolver } from "./VendorInteractive";
import { RevealObserver } from "./RevealObserver";
import { PLAN_LIST, TRIAL_DAYS } from "@/lib/plans";
import { formatInr } from "@/components/subscriptions/subscription-ui";

const install = [
  ["Tell us about your shop", "Fill in the short form below. Our team reaches out and guides your onboarding.", ["Free", "Team-guided"]],
  ["Sign in and add your details", "Sign in with Google or email. Add your shop details and the bank account or UPI ID for payouts. Our team verifies it before payouts unlock.", ["Google or email"]],
  ["Download the Print Agent", "Get the app for your shop PC from Printer setup. No Python or manual set-up.", ["Windows 10 / 11", "Windows 7 SP1", "Raspberry Pi / Linux"]],
  ["Paste your one-time link", "Create a private link in your dashboard and paste it into the agent. It works once and expires in 10 minutes.", ["Single use", "10 minutes"]],
  ["Choose printers and rates", "Use one printer for everything, or separate ones for colour and black & white. Then set your per-page rates.", ["Your rates"]],
  ["Print a test and go live", "Put your shop QR at the counter. The agent runs quietly in the tray. Keep the PC awake and online.", ["QR at your counter"]],
] as const;

const needs = [
  [MonitorCheck, "A shop PC", "Windows 10/11, Windows 7 SP1, or a Raspberry Pi."],
  [Printer, "Your printer", "Any printer already set up on that PC."],
  [Wifi, "Internet", "The agent only connects outward. No router changes."],
] as const;

const benefits = [
  [Wallet, "Paid before you print", "Every online job is paid up front. No unpaid orders."],
  [SlidersHorizontal, "Your prices", "Set your own rates. Customers see the exact total."],
  [Activity, "Live queue", "See jobs, payments and printer status in one place."],
  [Undo2, "Refunds handled", "Failed jobs are refunded without you chasing."],
  [WifiOff, "Reconnects itself", "Paid jobs wait in the queue if the internet drops."],
  [ShieldCheck, "Files stay private", "Short-lived links, deleted right after printing."],
  [Printer, "Your own printer", "Standard Windows and CUPS printing. No vendor software."],
  [QrCode, "A QR for your counter", "Customers scan and print. No app to download."],
] as const;

const payoutPath = [
  ["Customer pays", "By UPI, before printing."],
  ["Payment confirmed", "Verified server to server."],
  ["You print", "The job joins your balance."],
  ["You request a payout", "Once your details are verified."],
  ["Money reaches you", "Sent after a quick review."],
] as const;

const trust = [
  [Lock, "Payment confirmed first", "Jobs reach your printer only after our payment partner confirms, never from a customer's browser."],
  [ShieldCheck, "Outbound-only agent", "Your shop network stays closed. Nothing to open or forward."],
  [Trash2, "Documents deleted", "Files are removed from your PC right after printing."],
] as const;

function R({ children, d = 0, className = "" }: { children: ReactNode; d?: number; className?: string }) {
  return <div className={`hm-reveal ${className}`} style={{ ["--d" as string]: `${d}ms` }}>{children}</div>;
}

export function VendorHomepage() {
  return <div className="hm-site hp" id="top"><RevealObserver /><SiteHeader /><main id="main-content">

    <div className="hp-hero-wrap">
      <section className="hp-hero hm-wrap">
        <div className="hp-hero-copy">
          <h1>Your counter.<br />Your printer.<br /><em>Always open.</em></h1>
          <p className="hp-lead">Turn the PC and printer you already have into a self-serve print point. Customers upload and pay from their phone. You just print.</p>
          <div className="hp-actions">
            <Link href="#waitlist" className="hp-cta">Connect my shop <span><ArrowUpRight size={20} strokeWidth={2.4} /></span></Link>
            <Link prefetch={false} href="/vendor/login" className="hp-link">Partner sign in <ArrowRight size={18} /></Link>
          </div>
          <ul className="hp-checks"><li><i><Check size={13} strokeWidth={3.2} /></i>No new hardware</li><li><i><Check size={13} strokeWidth={3.2} /></i>Free to join</li><li><i><Check size={13} strokeWidth={3.2} /></i>{TRIAL_DAYS}-day free trial</li></ul>
        </div>
        <figure className="hp-visual">
          <Image src="/images/brand/himmer-print-flow.webp" alt="A phone scanning a shop QR code next to a printer" width={1344} height={752} priority sizes="(max-width: 900px) 100vw, 50vw" />
          <div className="hp-chip hp-chip-a" aria-hidden="true"><span className="hp-chip-ico"><IndianRupee size={16} /></span><span><strong>New order paid</strong><small>UPI · confirmed</small></span></div>
          <div className="hp-chip hp-chip-b" aria-hidden="true"><span className="hp-chip-ico"><Banknote size={16} /></span><span><strong>Payout ready</strong><small>Request anytime</small></span></div>
          <figcaption><span className="hp-cap-ico"><Printer size={22} /></span><span><strong>Your shop. Now connected.</strong><small>Existing PC, existing printer, one QR.</small></span></figcaption>
        </figure>
      </section>
    </div>

    <div className="hm-wrap"><ul className="hp-proof">{[[IndianRupee, "₹0 to join"], [MonitorCheck, "Uses your existing PC"], [Wallet, "Paid before you print"], [Printer, "Works with any printer"]].map(([Icon, label]) => { const I = Icon as typeof Printer; return <li key={String(label)}><span><I size={22} strokeWidth={2} /></span>{String(label)}</li>; })}</ul></div>

    <section id="problems" className="hp-section hm-wrap">
      <R><div className="hp-head"><p className="hp-eyebrow"><span /> EVERYDAY HEADACHES, SOLVED</p><h2>The problems you deal with.<br />And how they go away.</h2></div></R>
      <ProblemSolver />
    </section>

    <section id="install" className="hp-section hm-wrap hp-install-grid">
      <R className="hm-install-intro"><div className="hp-head"><p className="hp-eyebrow"><span /> GO LIVE</p><h2>Six steps.<br />No technician needed.</h2></div><p className="hp-lead">You install one small app on the PC you already use. Print a test page before a single customer arrives.</p><Link href="#waitlist" className="hp-cta">Start with step one <span><ArrowUpRight size={20} strokeWidth={2.4} /></span></Link></R>
      <ol className="hm-install">{install.map(([title, text, tags], i) => <li key={title} className="hm-reveal hm-install-item" style={{ ["--d" as string]: `${i * 60}ms` }}><span className="hm-install-dot">{i + 1}</span><div className="hm-install-body"><h3>{title}</h3><p>{text}</p><div className="hm-install-tags">{tags.map((t) => <span key={t}>{t}</span>)}</div></div></li>)}</ol>
    </section>

    <section id="what-you-need" className="hp-section hm-wrap">
      <R><div className="hp-head"><p className="hp-eyebrow"><span /> WHAT YOU NEED</p><h2>Three things.<br />You already have them.</h2></div></R>
      <ol className="hp-steps hp-steps-3">{needs.map(([Icon, title, text], i) => <li key={title} className="hm-reveal" style={{ ["--d" as string]: `${i * 80}ms` }}><span className="hp-tile"><Icon size={26} strokeWidth={2} /></span><h3>{title}</h3><p>{text}</p></li>)}</ol>
    </section>

    <section id="benefits" className="hp-section hm-wrap">
      <R><div className="hp-head"><p className="hp-eyebrow"><span /> WHAT YOU GET</p><h2>Less chasing.<br />More printing.</h2></div></R>
      <ol className="hp-steps">{benefits.map(([Icon, title, text], i) => <li key={title} className="hm-reveal" style={{ ["--d" as string]: `${(i % 4) * 80}ms` }}><span className="hp-step-no">0{i + 1}</span><span className="hp-tile"><Icon size={26} strokeWidth={2} /></span><h3>{title}</h3><p>{text}</p></li>)}</ol>
    </section>

    <section id="earnings" className="hp-section hm-wrap">
      <R><div className="hp-head"><p className="hp-eyebrow"><span /> HOW YOU EARN</p><h2>See what a month<br />could look like.</h2></div></R>
      <EarningsCalculator />
      <R><ol className="hm-payout-path">{payoutPath.map(([t, d]) => <li key={t}><strong>{t}</strong>{d}</li>)}</ol></R>
    </section>

    <section id="pricing" className="hp-section hm-wrap">
      <R><div className="hp-head"><p className="hp-eyebrow"><span /> PRICING</p><h2>Start free for 7 days.<br />Then pick a plan.</h2></div></R>
      <div className="hm-plans hm-plans-3">
        <R><div className="hm-plan main"><span className="hm-plan-badge">NO PAYMENT NEEDED</span><h3>Free trial</h3><div className="hm-plan-price"><b>₹0</b><span>for {TRIAL_DAYS} days</span></div><p className="hm-plan-sub">Full Pro access for {TRIAL_DAYS} days. Start it with one tap after you sign in. No card, no set-up fee.</p><ul className="hm-check-list"><li><Check size={18}/> Unlimited prints during the trial</li><li><Check size={18}/> Live queue, analytics, payout history</li><li><Check size={18}/> Print Agent for Windows and Raspberry Pi</li></ul><Link href="#waitlist" className="hp-cta hp-cta-light">Connect my shop <span><ArrowUpRight size={20} strokeWidth={2.4} /></span></Link></div></R>
        {PLAN_LIST.map((plan, i) => <R key={plan.id} d={(i + 1) * 120}><div className="hm-plan"><span className="hm-plan-badge">{plan.quota === null ? "UNLIMITED" : `${plan.quota.toLocaleString("en-IN")} PRINTS`}</span><h3>{plan.name}</h3><div className="hm-plan-price"><b>{formatInr(plan.price_paise)}</b><span>per month</span></div><p className="hm-plan-sub">{plan.quota === null ? "No limit on prints." : `Up to ${plan.quota.toLocaleString("en-IN")} prints every month.`} A print is one paid print job.</p><ul className="hm-check-list">{plan.benefits.map((b) => <li key={b}><Check size={18}/> {b}</li>)}</ul><Link href="#waitlist" className="hp-link">Start with the free trial <ArrowRight size={18}/></Link></div></R>)}
      </div>
      <R><div className="hm-reassure"><span><CheckCircle2 size={18}/> No payment to start the trial</span><span><CheckCircle2 size={18}/> Choose Plus or Pro when it ends</span><span><CheckCircle2 size={18}/> Each plan runs for 30 days</span></div></R>
      <R><p className="hm-pricing-faq"><strong>Do I need a card for the trial?</strong> No. You get full Pro access for {TRIAL_DAYS} days, and a reminder shows in your dashboard before it ends so you can choose Plus or Pro.</p></R>
    </section>

    <section id="trust" className="hp-section hm-wrap">
      <R><div className="hp-head"><p className="hp-eyebrow"><span /> BUILT TO BE TRUSTED</p><h2>Secure by design.</h2></div></R>
      <ol className="hp-steps hp-steps-3">{trust.map(([Icon, title, text], i) => <li key={title} className="hm-reveal" style={{ ["--d" as string]: `${i * 80}ms` }}><span className="hp-tile"><Icon size={26} strokeWidth={2} /></span><h3>{title}</h3><p>{text}</p></li>)}</ol>
      <R><div className="hp-fine flex flex-wrap items-center justify-between gap-4"><span>Read the <Link href="/vendor/terms">Partner Agreement</Link> and <Link href="/vendor/privacy">Partner Privacy Policy</Link>.</span><ShareButton title="HIMMER for Print Shops" text="Turn your shop PC and printer into a self-serve print point with HIMMER. Free to join." url={`${process.env.NEXT_PUBLIC_APP_URL || "https://www.himmer.in"}/for-vendors`} label="Share with another shop" /></div></R>
    </section>

    <section id="waitlist" className="hm-wrap hp-join-wrap">
      <R className="hp-join">
        <div className="hp-join-copy">
          <p className="hp-eyebrow hp-eyebrow-light"><span /> GET STARTED</p>
          <h2>Bring HIMMER<br />to your shop.</h2>
          <p>Fill in the form and we&apos;ll reach out to walk you through setup.</p>
          <ul><li><Check size={18} /> Free to get started</li><li><Check size={18} /> We set it up with you</li><li><Check size={18} /> Your existing equipment</li></ul>
        </div>
        <div className="hp-join-form"><WaitlistForm /></div>
      </R>
    </section>

    <section className="hp-section hm-wrap hp-faq">
      <R><div className="hp-head"><p className="hp-eyebrow"><span /> GOOD TO KNOW</p><h2>Questions shop owners ask first.</h2><Link href="/support" className="hp-link">Visit the help centre <ArrowUpRight size={18} /></Link></div></R>
      <R d={100}><div className="hp-faq-list">{vendorFaqs.map(({ q, a }) => <details key={q}><summary>{q}<span aria-hidden="true"><Plus size={18} strokeWidth={2.4} /></span></summary><p>{a}</p></details>)}</div></R>
    </section>

    <section className="hm-wrap hp-final-wrap">
      <R className="hp-final">
        <h2>Ready when your<br />next customer is.</h2>
        <p>Connect your shop and start taking orders.</p>
        <Link href="#waitlist" className="hp-cta hp-cta-light">Connect my shop <span><ArrowUpRight size={20} strokeWidth={2.4} /></span></Link>
        <Download className="hp-final-ico" size={240} strokeWidth={1} aria-hidden="true" />
      </R>
    </section>

  </main><SiteFooter /></div>;
}

export default VendorHomepage;
