"use client";

import { useState, useEffect, useRef } from "react";
import { AdminSidebar, type AdminSection } from "./AdminSidebar";
import { AdminSections } from "./AdminSections";
import { AdminAnalytics } from "./AdminAnalytics";
import { AdminPayoutsHub } from "./AdminPayoutsHub";
import { AdminVendors } from "./AdminVendors";
import { AdminSubscriptions } from "./AdminSubscriptions";
import { AdminPrinters } from "./AdminPrinters";
import { AdminBankVerifications } from "./AdminBankVerifications";
import { DashboardClient } from "@/app/dashboard/DashboardClient";

interface Props {
  adminEmail: string | null;
}

const STORAGE_KEY = "printbuddy_admin_section";

const SECTION_TITLES: Record<AdminSection, string> = {
  overview: "Overview",
  analytics: "Platform analytics",
  payouts: "Payouts",
  bankVerifications: "Bank verifications",
  vendors: "Vendors",
  subscriptions: "Subscriptions",
  printers: "Printers",
  shops: "Shops",
};

const VALID_SECTIONS: AdminSection[] = [
  "overview",
  "analytics",
  "payouts",
  "bankVerifications",
  "vendors",
  "subscriptions",
  "printers",
  "shops",
];

export function AdminDashboardShell({ adminEmail }: Props) {
  const [section, setSection] = useState<AdminSection>("overview");
  const hydratedRef = useRef(false);
  // Read once: React's dev double-run would otherwise see the URL after we reset it to "overview".
  const initialSectionRef = useRef<string | null | undefined>(undefined);
  const [pendingPayouts, setPendingPayouts] = useState(0);
  const [pendingBankVerifications, setPendingBankVerifications] = useState(0);

  useEffect(() => {
    try {
      // A ?section= link wins over the last section remembered in this browser.
      if (initialSectionRef.current === undefined) {
        initialSectionRef.current =
          new URLSearchParams(window.location.search).get("section") ?? localStorage.getItem(STORAGE_KEY);
      }
      const stored = initialSectionRef.current;
      if (stored && (VALID_SECTIONS as string[]).includes(stored)) {
        setTimeout(() => setSection(stored as AdminSection), 0);
      }
    } catch {
      // ignore
    } finally {
      hydratedRef.current = true;
    }
  }, []);

  useEffect(() => {
    if (!hydratedRef.current) return;
    try {
      localStorage.setItem(STORAGE_KEY, section);
      // Keep the address bar in step so reloads and copied links open this section.
      const url = new URL(window.location.href);
      if (url.searchParams.get("section") !== section) {
        url.searchParams.set("section", section);
        window.history.replaceState(window.history.state, "", url);
      }
    } catch {
      // ignore
    }
  }, [section]);

  // Poll pending counts so sidebar badges stay fresh across tabs.
  useEffect(() => {
    let cancelled = false;
    const fetchCounts = async () => {
      try {
        const [payoutsRes, banksRes] = await Promise.all([
          fetch("/api/admin/payouts?status=pending"),
          fetch("/api/admin/vendors/bank?countOnly=1"),
        ]);
        if (!cancelled && payoutsRes.ok) {
          const data = await payoutsRes.json();
          setPendingPayouts((data.requests ?? []).length);
        }
        if (!cancelled && banksRes.ok) {
          const data = await banksRes.json();
          setPendingBankVerifications(typeof data.pending_count === "number" ? data.pending_count : 0);
        }
      } catch {
        // ignore
      }
    };
    fetchCounts();
    const interval = setInterval(fetchCounts, 30_000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  return (
    <div className="pb-admin-shell min-h-screen flex">
      <AdminSidebar
        active={section}
        onSelect={setSection}
        email={adminEmail}
        pendingPayouts={pendingPayouts}
        pendingBankVerifications={pendingBankVerifications}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <header className="pb-glass-bar sticky top-0 z-20 h-16 flex items-center justify-between px-6 lg:px-8 border-b shrink-0">
          <h1 className="text-base font-semibold text-zinc-900 ml-12 lg:ml-0">{SECTION_TITLES[section]}</h1>
          <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700">
            Admin Portal
          </span>
        </header>

        <main className="pb-dashboard-main flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <div className="max-w-7xl mx-auto">
            {section === "overview" && <DashboardClient />}
            {section === "analytics" && <AdminAnalytics />}
            {section === "payouts" && <AdminPayoutsHub onCountChange={setPendingPayouts} />}
            {section === "bankVerifications" && (
              <AdminBankVerifications onCountChange={setPendingBankVerifications} />
            )}
            {section === "vendors" && <AdminVendors />}
            {section === "subscriptions" && <AdminSubscriptions />}
            {section === "printers" && <AdminPrinters />}
            {section === "shops" && <AdminSections />}
          </div>
        </main>
      </div>
    </div>
  );
}
