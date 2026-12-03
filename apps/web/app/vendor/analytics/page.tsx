"use client";

import { useState, useEffect, useCallback } from "react";
import { RefreshCw } from "lucide-react";
import { SegmentedControl } from "@/components/vendor/SegmentedControl";
import { StatTile } from "@/components/vendor/StatTile";
import { SimpleBarChart } from "@/components/vendor/SimpleBarChart";
import { StatusPill } from "@/components/StatusPill";
import type { JobStatus } from "@/components/StatusPill";
import { JobErrorLog } from "@/components/vendor/JobErrorLog";

type Period = "day" | "week" | "month" | "all";

type SummaryStats = {
  total_prints: number;
  total_revenue_paise: number;
  color_prints: number;
  bw_prints: number;
  color_revenue_paise: number;
  bw_revenue_paise: number;
  total_jobs: number;
  online_revenue_paise: number;
  cash_revenue_paise: number;
  failed_jobs: number;
  refunded_jobs: number;
};

type AnalyticsResponse = {
  period: Period;
  since: string;
  summary: SummaryStats;
  lifetime: SummaryStats;
  series: Array<{
    bucket: string;
    prints: number;
    revenue_paise: number;
    color_prints: number;
    bw_prints: number;
  }>;
  recent: Array<{
    id: string;
    created_at: string;
    status: string;
    price_paise: number;
    pages: number;
    copies: number;
    color: boolean;
    paper: string;
    file_name: string;
    payment_method: "online" | "cash";
    failure_reason: string | null;
  }>;
  generated_at: string;
};

function formatPaise(paise: number): string {
  return `\u20b9${(paise / 100).toFixed(2)}`;
}

const PERIOD_OPTIONS: { label: string; value: Period }[] = [
  { label: "Today", value: "day" },
  { label: "This week", value: "week" },
  { label: "This month", value: "month" },
  { label: "All time", value: "all" },
];

function SkeletonTile() {
  return <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 h-24 animate-pulse" />;
}

export default function AnalyticsPage() {
  const [period, setPeriod] = useState<Period>("day");
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [chartMode, setChartMode] = useState<"prints" | "revenue">("prints");
  const [error, setError] = useState("");

  const fetchAnalytics = useCallback(async (p: Period) => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/vendor/analytics?period=${p}`, { cache: "no-store" });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || "Could not load analytics.");
      setData(result);
    } catch {
      setError("Analytics could not be refreshed. Please try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void fetchAnalytics(period), 0);
    return () => clearTimeout(timer);
  }, [fetchAnalytics, period]);

  const s = data?.summary;
  const lt = data?.lifetime;
  const series = data?.series ?? [];
  const recent = data?.recent ?? [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h2 className="text-lg font-semibold text-zinc-900">Analytics</h2>
          <p className="mt-1 text-xs text-zinc-500">India time · refreshed from live print jobs</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => fetchAnalytics(period)} disabled={loading} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-zinc-200 bg-white px-3 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            Refresh
          </button>
          <SegmentedControl
          options={PERIOD_OPTIONS}
          value={period}
          onChange={(p) => setPeriod(p)}
          ariaLabel="Time period"
          />
        </div>
      </div>

      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      {/* Summary tiles */}
      {loading ? (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[...Array(8)].map((_, i) => <SkeletonTile key={i} />)}
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <StatTile label="Total prints" value={(s?.total_prints ?? 0).toString()} />
          <StatTile label="Total revenue" value={formatPaise(s?.total_revenue_paise ?? 0)} />
          <StatTile label="Colour prints" value={(s?.color_prints ?? 0).toString()} />
          <StatTile label="B&W prints" value={(s?.bw_prints ?? 0).toString()} />
          <StatTile label="Colour revenue" value={formatPaise(s?.color_revenue_paise ?? 0)} />
          <StatTile label="B&W revenue" value={formatPaise(s?.bw_revenue_paise ?? 0)} />
          <StatTile label="Online collection" value={formatPaise(s?.online_revenue_paise ?? 0)} />
          <StatTile label="Cash collection" value={formatPaise(s?.cash_revenue_paise ?? 0)} />
        </div>
      )}

      {/* Lifetime summary bar — shown for day/week/month so vendor always sees all-time numbers */}
      {!loading && period !== "all" && lt && (
        <div className="bg-indigo-50 border border-indigo-100 rounded-2xl px-5 py-4">
          <p className="text-xs font-semibold text-indigo-500 uppercase tracking-wide mb-3">All-time lifetime</p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div>
              <p className="text-xs text-indigo-400">Total revenue</p>
              <p className="text-lg font-bold text-indigo-900 tabular-nums">{formatPaise(lt.total_revenue_paise)}</p>
            </div>
            <div>
              <p className="text-xs text-indigo-400">Total prints</p>
              <p className="text-lg font-bold text-indigo-900 tabular-nums">{lt.total_prints.toLocaleString("en-IN")}</p>
            </div>
            <div>
              <p className="text-xs text-indigo-400">Jobs completed</p>
              <p className="text-lg font-bold text-indigo-900 tabular-nums">{lt.total_jobs.toLocaleString("en-IN")}</p>
            </div>
            <div>
              <p className="text-xs text-indigo-400">Online / Cash</p>
              <p className="text-lg font-bold text-indigo-900 tabular-nums">
                {formatPaise(lt.online_revenue_paise)}{" "}
                <span className="text-sm font-normal text-indigo-400">/{" "}{formatPaise(lt.cash_revenue_paise)}</span>
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Chart — hidden for all-time since there's no time series */}
      {period !== "all" && loading ? (
        <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 h-72 animate-pulse" />
      ) : period !== "all" && series.length === 0 ? (
        <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 p-10 text-center">
          <p className="text-sm text-zinc-400">No paid prints in this window yet.</p>
        </div>
      ) : period !== "all" ? (
        <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 p-6 space-y-4">
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <h3 className="text-sm font-semibold text-zinc-700">
              {chartMode === "prints" ? "Prints" : "Revenue"} over time
            </h3>
            <SegmentedControl
              options={[
                { label: "Prints", value: "prints" },
                { label: "Revenue", value: "revenue" },
              ]}
              value={chartMode}
              onChange={setChartMode}
              ariaLabel="Chart data mode"
            />
          </div>
          <SimpleBarChart data={series} mode={chartMode} height={240} />
        </div>
      ) : null}

      {/* Recent jobs table */}
      <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 overflow-hidden">
        <div className="px-6 py-4 border-b border-zinc-100">
          <h3 className="text-sm font-semibold text-zinc-700">Recent jobs</h3>
        </div>
        {loading ? (
          <div className="px-6 py-8 space-y-3 animate-pulse">
            {[...Array(5)].map((_, i) => (
              <div key={i} className="h-8 bg-zinc-100 rounded-lg" />
            ))}
          </div>
        ) : recent.length === 0 ? (
          <div className="px-6 py-10 text-center">
            <p className="text-sm text-zinc-400">No paid prints in this window yet.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left border-b border-zinc-100">
                  <th className="px-6 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">File</th>
                  <th className="px-4 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Pages</th>
                  <th className="px-4 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Type</th>
                  <th className="px-4 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Amount</th>
                  <th className="px-4 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Payment</th>
                  <th className="px-4 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Status</th>
                  <th className="px-4 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Error log</th>
                  <th className="px-6 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Time</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((job) => (
                  <tr key={job.id} className="border-b border-zinc-100 hover:bg-zinc-50 transition-colors">
                    <td className="px-6 py-3">
                      <span className="truncate block max-w-[180px] text-zinc-900 font-medium" title={job.file_name}>
                        {job.file_name}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-zinc-600 tabular-nums">{job.pages}&times;{job.copies}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                        job.color ? "bg-indigo-100 text-indigo-700" : "bg-zinc-100 text-zinc-600"
                      }`}>
                        {job.color ? "Colour" : "B&W"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-zinc-900 tabular-nums">{formatPaise(job.price_paise)}</td>
                    <td className="px-4 py-3"><span className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-semibold ${job.payment_method === "cash" ? "bg-emerald-100 text-emerald-700" : "bg-blue-100 text-blue-700"}`}>{job.payment_method === "cash" ? "Cash" : "Online"}</span></td>
                    <td className="px-4 py-3"><StatusPill status={job.status as JobStatus} /></td>
                    <td className="px-4 py-3"><JobErrorLog reason={job.failure_reason} /></td>
                    <td className="px-6 py-3 text-zinc-400 text-xs">
                      {new Date(job.created_at).toLocaleString("en-IN", {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
