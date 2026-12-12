"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { SimpleBarChart } from "@/components/vendor/SimpleBarChart";

type Granularity = "day" | "week" | "month";

interface Overview {
  range: { from: string; to: string; granularity: Granularity };
  kpis: { today_paise: number; week_paise: number; month_paise: number; lifetime_paise: number; lifetime_prints: number };
  range_totals: { revenue_paise: number; prints: number; jobs: number };
  settlement: { auto_settled_paise: number; cash_paise: number; held_with_himmer_paise: number };
  transactions: { captured: number; failed: number; refunded: number; pending: number; refunded_paise: number };
  payouts: { pending_paise: number; approved_paise: number; paid_paise: number };
  series: { bucket: string; prints: number; color_prints: number; bw_prints: number; revenue_paise: number }[];
}

export function formatPaise(p: number): string {
  return `₹${(p / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const daysAgo = (day: string, n: number) => new Date(Date.parse(day) - n * 86_400_000).toISOString().slice(0, 10);

const PRESETS: { label: string; days: number; g: Granularity }[] = [
  { label: "7 days", days: 6, g: "day" },
  { label: "30 days", days: 29, g: "day" },
  { label: "12 weeks", days: 83, g: "week" },
  { label: "12 months", days: 364, g: "month" },
];

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 p-4">
      <p className="text-xs font-medium text-zinc-500">{label}</p>
      <p className="mt-1 text-xl font-bold text-zinc-900 tabular-nums">{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-zinc-400">{hint}</p>}
    </div>
  );
}

/** KPIs + revenue/prints charts with day/week/month and a date range. Optional shopId scopes it to one vendor. */
export function AdminRevenuePanel({ shopId }: { shopId?: string }) {
  const [to, setTo] = useState(istToday);
  const [from, setFrom] = useState(() => daysAgo(istToday(), 29));
  const [granularity, setGranularity] = useState<Granularity>("day");
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The query key whose answer is on screen; loading while it differs from the current one.
  const [loadedKey, setLoadedKey] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const qs = new URLSearchParams({ from, to, granularity, ...(shopId ? { shopId } : {}) });
    fetch(`/api/admin/payouts/overview?${qs}`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) setError(body.error ?? "Could not load revenue");
        else {
          setError(null);
          setData(body);
        }
      })
      .catch(() => !cancelled && setError("Could not load revenue"))
      .finally(() => !cancelled && setLoadedKey(qs.toString()));
    return () => {
      cancelled = true;
    };
  }, [from, to, granularity, shopId]);

  const loading = loadedKey !== new URLSearchParams({ from, to, granularity, ...(shopId ? { shopId } : {}) }).toString();
  const input = "px-3 py-1.5 rounded-xl border border-zinc-200 text-sm bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600";

  return (
    <div className="space-y-4">
      {data && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <Kpi label="Today" value={formatPaise(data.kpis.today_paise)} />
          <Kpi label="This week" value={formatPaise(data.kpis.week_paise)} hint="From Monday" />
          <Kpi label="This month" value={formatPaise(data.kpis.month_paise)} />
          <Kpi label="Lifetime revenue" value={formatPaise(data.kpis.lifetime_paise)} />
          <Kpi label="Lifetime prints" value={data.kpis.lifetime_prints.toLocaleString("en-IN")} hint="Sheets" />
        </div>
      )}

      <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 p-5 space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="inline-flex rounded-xl bg-zinc-100 p-1" role="group" aria-label="Group by">
            {(["day", "week", "month"] as Granularity[]).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGranularity(g)}
                aria-pressed={granularity === g}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${granularity === g ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500"}`}
              >
                {g === "day" ? "Daily" : g === "week" ? "Weekly" : "Monthly"}
              </button>
            ))}
          </div>
          <label className="text-xs text-zinc-500">
            From
            <input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} className={`${input} block mt-1`} />
          </label>
          <label className="text-xs text-zinc-500">
            To
            <input type="date" value={to} min={from} max={istToday()} onChange={(e) => e.target.value && setTo(e.target.value)} className={`${input} block mt-1`} />
          </label>
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  const today = istToday();
                  setTo(today);
                  setFrom(daysAgo(today, p.days));
                  setGranularity(p.g);
                }}
                className="px-2.5 py-1.5 rounded-lg border border-zinc-200 text-xs font-medium text-zinc-600 hover:bg-zinc-50"
              >
                {p.label}
              </button>
            ))}
          </div>
          {loading && <Loader2 className="w-4 h-4 text-zinc-400 animate-spin" aria-label="Loading" />}
        </div>

        {error && <p className="text-sm text-red-600" role="alert">{error}</p>}

        {data && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
              <div><p className="text-xs text-zinc-500">Revenue in range</p><p className="font-bold tabular-nums">{formatPaise(data.range_totals.revenue_paise)}</p></div>
              <div><p className="text-xs text-zinc-500">Prints in range</p><p className="font-bold tabular-nums">{data.range_totals.prints.toLocaleString("en-IN")}</p></div>
              <div><p className="text-xs text-zinc-500">Paid jobs in range</p><p className="font-bold tabular-nums">{data.range_totals.jobs}</p></div>
            </div>
            <div>
              <p className="text-sm font-semibold text-zinc-900 mb-2">Revenue</p>
              <SimpleBarChart data={data.series} mode="revenue" height={220} />
            </div>
            <div>
              <p className="text-sm font-semibold text-zinc-900 mb-2">Prints</p>
              <SimpleBarChart data={data.series} mode="prints" height={200} />
            </div>
          </>
        )}
      </div>

      {data && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 p-4 space-y-1.5 text-sm">
            <p className="font-semibold text-zinc-900">How money settled (range)</p>
            <p className="flex justify-between"><span className="text-zinc-500">Auto-settled by Cashfree</span><span className="tabular-nums">{formatPaise(data.settlement.auto_settled_paise)}</span></p>
            <p className="flex justify-between"><span className="text-zinc-500">Held with HIMMER (manual payout)</span><span className="tabular-nums">{formatPaise(data.settlement.held_with_himmer_paise)}</span></p>
            <p className="flex justify-between"><span className="text-zinc-500">Cash at counter</span><span className="tabular-nums">{formatPaise(data.settlement.cash_paise)}</span></p>
          </div>
          <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 p-4 space-y-1.5 text-sm">
            <p className="font-semibold text-zinc-900">Transactions (range)</p>
            <p className="flex justify-between"><span className="text-zinc-500">Captured</span><span className="tabular-nums">{data.transactions.captured}</span></p>
            <p className="flex justify-between"><span className="text-zinc-500">Failed</span><span className="tabular-nums">{data.transactions.failed}</span></p>
            <p className="flex justify-between"><span className="text-zinc-500">Refunded</span><span className="tabular-nums">{data.transactions.refunded} · {formatPaise(data.transactions.refunded_paise)}</span></p>
          </div>
          <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 p-4 space-y-1.5 text-sm">
            <p className="font-semibold text-zinc-900">Manual payouts (all time)</p>
            <p className="flex justify-between"><span className="text-zinc-500">Pending</span><span className="tabular-nums">{formatPaise(data.payouts.pending_paise)}</span></p>
            <p className="flex justify-between"><span className="text-zinc-500">Approved</span><span className="tabular-nums">{formatPaise(data.payouts.approved_paise)}</span></p>
            <p className="flex justify-between"><span className="text-zinc-500">Paid</span><span className="tabular-nums">{formatPaise(data.payouts.paid_paise)}</span></p>
          </div>
        </div>
      )}
    </div>
  );
}
