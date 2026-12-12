"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { formatPaise } from "./AdminRevenuePanel";

interface Txn {
  id: string;
  created_at: string;
  amount_paise: number;
  status: string | null;
  method: string;
  order_id: string | null;
  payment_id: string | null;
  refund_status: string | null;
  job_status: string;
  sheets: number;
  color: boolean;
  shop_id: string;
  shop_name: string;
  settlement: "auto" | "manual" | "cash";
}

const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const daysAgo = (day: string, n: number) => new Date(Date.parse(day) - n * 86_400_000).toISOString().slice(0, 10);

const SETTLEMENT_LABEL = { auto: "Cashfree auto (T+1)", manual: "Held · manual payout", cash: "Cash at counter" };
const STATUS_CLASS: Record<string, string> = {
  captured: "bg-emerald-100 text-emerald-700",
  pending: "bg-amber-100 text-amber-700",
  failed: "bg-red-100 text-red-700",
  refunded: "bg-zinc-200 text-zinc-700",
};

/** Paged payment history with filters. `settlement="auto"` turns it into the Cashfree settlements view. */
export function AdminTransactions({ settlement, shopId }: { settlement?: "auto"; shopId?: string }) {
  const [to, setTo] = useState(istToday);
  const [from, setFrom] = useState(() => daysAgo(istToday(), 29));
  const [status, setStatus] = useState("");
  const [method, setMethod] = useState("");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Txn[]>([]);
  const [total, setTotal] = useState(0);
  // The query key whose answer is on screen; loading while it differs from the current one.
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const qs = new URLSearchParams({ from, to, page: String(page) });
  if (status) qs.set("status", status);
  if (method) qs.set("method", method);
  if (settlement) qs.set("settlement", settlement);
  if (shopId) qs.set("shopId", shopId);
  const queryKey = qs.toString();
  const loading = loadedKey !== queryKey;

  useEffect(() => {
    let cancelled = false;
    const qs = new URLSearchParams(queryKey);
    fetch(`/api/admin/transactions?${qs}`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) return setError(body.error ?? "Could not load transactions");
        setError(null);
        setRows(body.transactions ?? []);
        setTotal(body.total ?? 0);
      })
      .catch(() => !cancelled && setError("Could not load transactions"))
      .finally(() => !cancelled && setLoadedKey(qs.toString()));
    return () => {
      cancelled = true;
    };
  }, [queryKey]);

  const input = "px-3 py-1.5 rounded-xl border border-zinc-200 text-sm bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600";
  const pages = Math.max(1, Math.ceil(total / 50));
  const resetPage = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(1);
  };

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 p-5 space-y-4">
      {settlement === "auto" && (
        <p className="text-xs text-zinc-500">
          Orders split to the vendor through Cashfree Easy Split. Cashfree settles them to the vendor&apos;s bank/UPI on T+1 at 11 AM; refunds before settlement come out of the vendor&apos;s share.
        </p>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-zinc-500">From<input type="date" value={from} max={to} onChange={(e) => e.target.value && resetPage(setFrom)(e.target.value)} className={`${input} block mt-1`} /></label>
        <label className="text-xs text-zinc-500">To<input type="date" value={to} min={from} max={istToday()} onChange={(e) => e.target.value && resetPage(setTo)(e.target.value)} className={`${input} block mt-1`} /></label>
        <label className="text-xs text-zinc-500">Status
          <select value={status} onChange={(e) => resetPage(setStatus)(e.target.value)} className={`${input} block mt-1`}>
            <option value="">All</option><option value="captured">Captured</option><option value="pending">Pending</option><option value="failed">Failed</option><option value="refunded">Refunded</option>
          </select>
        </label>
        {!settlement && (
          <label className="text-xs text-zinc-500">Method
            <select value={method} onChange={(e) => resetPage(setMethod)(e.target.value)} className={`${input} block mt-1`}>
              <option value="">All</option><option value="online">Online</option><option value="cash">Cash</option>
            </select>
          </label>
        )}
        {loading && <Loader2 className="w-4 h-4 text-zinc-400 animate-spin" aria-label="Loading" />}
      </div>

      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-zinc-500 border-b border-zinc-100">
              <th className="py-2 pr-3 font-medium">Date</th>
              {!shopId && <th className="py-2 pr-3 font-medium">Shop</th>}
              <th className="py-2 pr-3 font-medium">Amount</th>
              <th className="py-2 pr-3 font-medium">Status</th>
              <th className="py-2 pr-3 font-medium">Method</th>
              <th className="py-2 pr-3 font-medium">Settlement</th>
              <th className="py-2 pr-3 font-medium">Job</th>
              <th className="py-2 font-medium">Order / payment id</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && !loading ? (
              <tr><td colSpan={8} className="py-10 text-center text-zinc-400">No transactions in this range.</td></tr>
            ) : rows.map((t) => (
              <tr key={t.id} className="border-b border-zinc-50 align-top">
                <td className="py-2 pr-3 whitespace-nowrap text-zinc-600">{new Date(t.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</td>
                {!shopId && <td className="py-2 pr-3 text-zinc-900">{t.shop_name}</td>}
                <td className="py-2 pr-3 font-semibold tabular-nums">{formatPaise(t.amount_paise)}</td>
                <td className="py-2 pr-3">
                  <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${STATUS_CLASS[t.status ?? ""] ?? "bg-zinc-100 text-zinc-600"}`}>{t.status ?? "—"}</span>
                  {t.refund_status && t.status !== "refunded" && <span className="block text-[11px] text-zinc-400 mt-0.5">refund {t.refund_status}</span>}
                </td>
                <td className="py-2 pr-3 text-zinc-600">{t.method}</td>
                <td className="py-2 pr-3 text-zinc-600">{t.status === "captured" ? SETTLEMENT_LABEL[t.settlement] : "—"}</td>
                <td className="py-2 pr-3 text-zinc-600">{t.sheets} {t.color ? "colour" : "B&W"} · {t.job_status}</td>
                <td className="py-2 text-[11px] text-zinc-400 font-mono break-all">{t.order_id ?? "—"}{t.payment_id ? ` / ${t.payment_id}` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-xs text-zinc-500">
        <span>{total} transaction{total === 1 ? "" : "s"}</span>
        <div className="flex items-center gap-2">
          <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="px-3 py-1.5 rounded-lg border border-zinc-200 disabled:opacity-40">Previous</button>
          <span>Page {page} of {pages}</span>
          <button type="button" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} className="px-3 py-1.5 rounded-lg border border-zinc-200 disabled:opacity-40">Next</button>
        </div>
      </div>
    </div>
  );
}
