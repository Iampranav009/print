import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight, ArrowUpRight, Check, FileText, IndianRupee, Lock, MonitorCheck, Plus, Printer,
  QrCode, SlidersHorizontal, Smartphone, Store, Wallet,
} from "lucide-react";
import { SiteHeader, SiteFooter } from "./SiteChrome";
import { LaunchFilm } from "./LaunchFilm";
import { RevealObserver } from "./RevealObserver";
import { printFaqs } from "./faq-data";

const proof = [
  [Smartphone, "Made for your phone"],
  [SlidersHorizontal, "Your print, your settings"],
  [IndianRupee, "Pay with UPI"],
  [Printer, "Your neighbourhood shop"],
] as const;

const steps = [
  [QrCode, "Scan the QR", "Open the shop's code with your camera. No app to install."],
  [FileText, "Upload and choose", "Pick your pages, copies and colour."],
  [Wallet, "Pay with UPI", "See the exact total before you pay."],
  [Printer, "Collect your print", "Show your 4-digit code at the printer."],
] as const;

const shopPoints = [
  [MonitorCheck, "No new hardware"],
  [Lock, "Paid before you print"],
  [SlidersHorizontal, "Your own rates"],
] as const;

function Reveal({ children, d = 0, className = "" }: { children: React.ReactNode; d?: number; className?: string }) {
  return <div className={`hm-reveal ${className}`} style={{ ["--d" as string]: `${d}ms` }}>{children}</div>;
}

export function Homepage() {
  return <div className="hm-site hp" id="top"><RevealObserver /><SiteHeader /><main id="main-content">

    <div className="hp-hero-wrap">
      <section className="hp-hero hm-wrap">
        <div className="hp-hero-copy">
          <h1>From your phone.<br />To the page.<br /><em>Just like that.</em></h1>
          <p className="hp-lead">Upload a document, see the exact price, pay with UPI and collect it at a shop near you.</p>
          <div className="hp-actions">
            <Link prefetch={false} href="/app/print" className="hp-cta">Print a document <span><ArrowUpRight size={20} strokeWidth={2.4} /></span></Link>
            <Link href="/for-vendors" className="hp-link">I run a print shop <ArrowRight size={18} /></Link>
          </div>
          <ul className="hp-checks"><li><i><Check size={13} strokeWidth={3.2} /></i>No app download</li><li><i><Check size={13} strokeWidth={3.2} /></i>Price before payment</li><li><i><Check size={13} strokeWidth={3.2} /></i>Pay with UPI</li></ul>
        </div>
        <figure className="hp-visual">
          <Image src="/images/brand/himmer-print-flow.webp" alt="A phone scanning a shop QR code next to a printer" width={1344} height={752} priority sizes="(max-width: 900px) 100vw, 50vw" />
          <div className="hp-chip hp-chip-a" aria-hidden="true"><span className="hp-chip-ico"><Lock size={16} /></span><span><strong>Price locked</strong><small>₹36.00 · 12 pages</small></span></div>
          <div className="hp-chip hp-chip-b" aria-hidden="true"><span className="hp-chip-ico"><Printer size={16} /></span><span><strong>Printing now</strong><small>Show your code</small></span></div>
          <figcaption><span className="hp-cap-ico"><QrCode size={22} /></span><span><strong>Your local printer. Now connected.</strong><small>Scan the shop QR to start.</small></span></figcaption>
        </figure>
      </section>
    </div>

    <div className="hm-wrap"><ul className="hp-proof">{proof.map(([Icon, label]) => <li key={label}><span><Icon size={22} strokeWidth={2} /></span>{label}</li>)}</ul></div>

    <section id="film" className="hm-section hm-wrap hm-film-section" aria-labelledby="film-title">
      <div className="hm-section-heading">
        <div>
          <p className="hm-eyebrow"><span /> SEE IT IN ACTION</p>
          <h2 id="film-title">Watch a print happen,<br />start to finish.</h2>
        </div>
        <p>Scan the QR. Upload from your phone. Pay with UPI. Pick up your print. No app to download, no WhatsApp, no waiting. <strong>Turn the sound on</strong> for the full story.</p>
      </div>
      <LaunchFilm />
    </section>

    <section id="how-it-works" className="hp-section hm-wrap">
      <Reveal><div className="hp-head"><p className="hp-eyebrow"><span /> HOW IT WORKS</p><h2>A few taps.<br />A fresh stack of pages.</h2></div></Reveal>
      <ol className="hp-steps">{steps.map(([Icon, title, text], i) => <li key={title} className="hm-reveal" style={{ ["--d" as string]: `${i * 80}ms` }}><span className="hp-step-no">0{i + 1}</span><span className="hp-tile"><Icon size={26} strokeWidth={2} /></span><h3>{title}</h3><p>{text}</p></li>)}</ol>
    </section>

    <section id="for-shops" className="hm-wrap hp-shops-wrap">
      <Reveal className="hp-shops">
        <div className="hp-shops-copy">
          <p className="hp-eyebrow hp-eyebrow-light"><span /> FOR PRINT SHOPS</p>
          <h2>Run a print shop?<br />Bring it online.</h2>
          <p>Use the PC and printer you already have. Free to join.</p>
          <ul>{shopPoints.map(([Icon, label]) => <li key={label}><span><Icon size={18} /></span>{label}</li>)}</ul>
          <Link href="/for-vendors" className="hp-cta hp-cta-light">See how shops join <span><ArrowUpRight size={20} strokeWidth={2.4} /></span></Link>
        </div>
        <div className="hp-shops-art" aria-hidden="true">
          <div className="hp-glass"><span><FileText size={20} /></span><p><strong>Document received</strong><small>Options chosen by the customer</small></p><Check size={20} /></div>
          <div className="hp-glass"><span><IndianRupee size={20} /></span><p><strong>Paid by UPI</strong><small>Confirmed before printing</small></p><Check size={20} /></div>
          <div className="hp-glass hp-glass-live"><span><Store size={20} /></span><p><strong>Ready in your queue</strong><small>Printing now</small></p><i /></div>
        </div>
      </Reveal>
    </section>

    <section className="hp-section hm-wrap hp-faq">
      <Reveal><div className="hp-head"><p className="hp-eyebrow"><span /> GOOD TO KNOW</p><h2>Quick answers.</h2><Link href="/support" className="hp-link">Visit the help centre <ArrowUpRight size={18} /></Link></div></Reveal>
      <Reveal d={100}><div className="hp-faq-list">{printFaqs.map(({ q, a }) => <details key={q}><summary>{q}<span aria-hidden="true"><Plus size={18} strokeWidth={2.4} /></span></summary><p>{a}</p></details>)}</div></Reveal>
    </section>

    <section className="hm-wrap hp-final-wrap">
      <Reveal className="hp-final">
        <h2>Scan. Pay. Print.</h2>
        <p>Your next print is a few taps away.</p>
        <Link prefetch={false} href="/app/print" className="hp-cta hp-cta-light">Start printing <span><ArrowUpRight size={20} strokeWidth={2.4} /></span></Link>
        <Printer className="hp-final-ico" size={260} strokeWidth={1} aria-hidden="true" />
      </Reveal>
    </section>

  </main><SiteFooter /></div>;
}

export default Homepage;
