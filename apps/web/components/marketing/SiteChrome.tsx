import Link from "next/link";
import Image from "next/image";
import { ArrowUpRight, FileText, HelpCircle, Home, Instagram, Linkedin, LogIn, Menu, MessageCircle, Printer, Store, Youtube } from "lucide-react";
import { Brand } from "@/components/Brand";
import type { ReactNode } from "react";

const navLinks = [
  ["How it works", "/#how-it-works"],
  ["For print shops", "/for-vendors"],
  ["Pricing", "/for-vendors#pricing"],
  ["Help", "/support"],
];

export function SiteHeader() {
  return (
    <header className="hm-header">
      <div className="hm-wrap hm-header-inner">
        <Brand />
        <nav aria-label="Main navigation" className="hm-desktop-nav">
          {navLinks.map(([label, href]) => (
            <Link key={href} href={href}>
              {label}
            </Link>
          ))}
        </nav>
        <div className="hm-header-actions">
          <Link prefetch={false} href="/login" className="hm-signin">
            Sign in
          </Link>
          <Link prefetch={false} href="/app/print" className="hm-button hm-button-small">
            Start printing <ArrowUpRight size={16} />
          </Link>
          <details className="hm-mobile-nav">
            <summary aria-label="Open navigation">
              <Menu size={22} />
            </summary>
            <nav aria-label="Mobile navigation">
              {navLinks.map(([label, href]) => (
                <Link key={href} href={href}>
                  {label}
                </Link>
              ))}
              <Link prefetch={false} href="/vendor/login">Partner sign in</Link>
              <Link prefetch={false} href="/login">Customer sign in</Link>
            </nav>
          </details>
        </div>
      </div>
    </header>
  );
}

function FooterCol({
  heading,
  links,
}: {
  heading: string;
  links: { label: string; href: string; icon: ReactNode }[];
}) {
  return (
    <div>
      <h3 className="hm-footer-col-heading">{heading}</h3>
      {links.map(({ label, href, icon }) => (
        <Link key={href + label} href={href} prefetch={["/login", "/app/print", "/vendor/login"].includes(href) ? false : undefined} className="hm-footer-col-link">
          {icon}
          {label}
        </Link>
      ))}
    </div>
  );
}

export function SiteFooter() {
  return (
    <footer className="hm-footer">
      <div className="hm-wrap">
        <div className="hm-footer-top">
          <div className="hm-footer-brand-col">
            <Brand light large />
            <p className="hm-footer-tagline">
              The easy printing platform for students,
              <br />
              professionals and businesses in India.
            </p>
            <span className="hm-footer-location">
              Upload, pay via UPI, and pick up from a nearby print shop. Piloting in Yavatmal, Maharashtra.
            </span>
          </div>
          <nav aria-label="Footer navigation" className="hm-footer-nav-cols">
            <FooterCol
              heading="Printing"
              links={[
                { label: "Home", href: "/", icon: <Home size={14} /> },
                { label: "Start printing", href: "/app/print", icon: <Printer size={14} /> },
                { label: "Customer sign in", href: "/login", icon: <LogIn size={14} /> },
              ]}
            />
            <FooterCol
              heading="For print shops"
              links={[
                { label: "For print shops", href: "/for-vendors", icon: <FileText size={14} /> },
                { label: "Partner sign in", href: "/vendor/login", icon: <Store size={14} /> },
                { label: "Connect my shop", href: "/for-vendors#waitlist", icon: <ArrowUpRight size={14} /> },
              ]}
            />
            <FooterCol
              heading="Help"
              links={[
                { label: "Help centre", href: "/support", icon: <HelpCircle size={14} /> },
                { label: "Contact support", href: "/support#printing", icon: <MessageCircle size={14} /> },
              ]}
            />
          </nav>
        </div>
      </div>

      <div className="hm-footer-giant" aria-hidden="true">
        <div className="hm-wrap hm-footer-giant-inner">
          <Image src="/himmer-symbol.png" alt="" width={200} height={240} className="hm-footer-symbol" aria-hidden="true" />
          <span className="hm-footer-wordmark">HIMMER</span>
        </div>
      </div>

      <div className="hm-wrap">
        <div className="hm-footer-bottom">
          <span suppressHydrationWarning>© {new Date().getFullYear()} HIMMER</span>
          <nav aria-label="Legal navigation" className="hm-footer-legal">
            <Link href="/terms">Terms</Link>
            <Link href="/privacy">Privacy</Link>
            <Link href="/refund">Refunds</Link>
            <Link href="/vendor/terms">Partner terms</Link>
            <Link href="/vendor/privacy">Partner privacy</Link>
          </nav>
          <div className="hm-footer-social">
            <a href="https://instagram.com/himmer.in" target="_blank" rel="noopener noreferrer" aria-label="Instagram">
              <Instagram size={16} />
            </a>
            <a href="https://youtube.com/@himmer" target="_blank" rel="noopener noreferrer" aria-label="YouTube">
              <Youtube size={16} />
            </a>
            <a href="https://linkedin.com/company/himmer" target="_blank" rel="noopener noreferrer" aria-label="LinkedIn">
              <Linkedin size={16} />
            </a>
          </div>
        </div>
      </div>
    </footer>
  );
}
