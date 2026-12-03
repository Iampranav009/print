"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AlertTriangle, Clock } from "lucide-react";
import type { SubscriptionSummary } from "@/lib/subscription-types";
import { bannerFor, type BannerInfo } from "@/components/subscriptions/subscription-ui";

const TONES = {
  amber: "bg-amber-50 border-amber-200 text-amber-900",
  red: "bg-red-50 border-red-200 text-red-900",
} as const;

// Fetched client-side so the vendor layout stays fully server-rendered. Failure = no banner.
export function PlanBanner() {
  const pathname = usePathname();
  const [banner, setBanner] = useState<BannerInfo | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/vendor/subscription", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { subscription?: SubscriptionSummary } | null) => {
        if (!cancelled) setBanner(bannerFor(body?.subscription ?? null));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pathname]);

  if (!banner || pathname.startsWith("/vendor/plans")) return null;
  const Icon = banner.tone === "red" ? AlertTriangle : Clock;

  return (
    <div role="status" className={`mb-5 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-4 py-2.5 text-sm ${TONES[banner.tone]}`}>
      <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
      <p className="flex-1 min-w-[200px]">{banner.message}</p>
      <Link
        href="/vendor/plans"
        className="font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 rounded"
      >
        View plans
      </Link>
    </div>
  );
}
