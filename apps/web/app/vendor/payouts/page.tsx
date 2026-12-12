"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { Wallet, AlertCircle, CheckCircle2, Clock, XCircle, Loader2, ShieldAlert, ShieldCheck } from "lucide-react";

type PayoutStatus = "pending" | "approved" | "rejected" | "paid";

interface PayoutRequest {
  id: string;
  amount_paise: number;
  platform_fee_paise: number;
  net_payout_paise: number;
  status: PayoutStatus;
  note: string | null;
  admin_note: string | null;
  created_at: string;
  processed_at: string | null;
}

interface PayoutData {
  shop_id: string;
  platform_fee_bps: number;
  gross_revenue_paise: number;
  online_collection_paise: number;
  auto_settled_paise?: number;
  payouts_on_hold?: boolean;
  held_since?: string | null;
  cash_collection_paise: number;
  lifetime_available_paise: number;
  already_requested_paise: number;
  available_paise: number;
  has_bank: boolean;
  bank_verified: boolean;
  requests: PayoutRequest[];
}

function formatPaise(p: number): string {
  return `₹${(p / 100).toFixed(2)}`;
}

function StatusBadge({ status }: { status: PayoutStatus }) {
  const config: Record<PayoutStatus, { label: string; className: string; icon: React.ElementType }> = {
    pending: { label: "Pending review", className: "bg-amber-100 text-amber-700", icon: Clock },
    approved: { label: "Approved", className: "bg-blue-100 text-blue-700", icon: CheckCircle2 },
    paid: { label: "Paid", className: "bg-emerald-100 text-emerald-700", icon: CheckCircle2 },
    rejected: { label: "Rejected", className: "bg-red-100 text-red-700", icon: XCircle },
  };
  const { label, className, icon: Icon } = config[status];
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ${className}`}>
      <Icon className="w-3.5 h-3.5" />
      {label}
    </span>
  );
}

export default function VendorPayoutsPage() {
  const [data, setData] = useState<PayoutData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/vendor/payouts");
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setLoadError(body.error ?? `Failed to load payout balance (${res.status})`);
        return;
      }
      setData(await res.json());
      setLoadError(null);
    } catch {
      setLoadError("Could not reach server to load payout balance.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const initialLoad = setTimeout(load, 0);
    const interval = setInterval(load, 30_000);
    return () => {
      clearTimeout(initialLoad);
      clearInterval(interval);
    };
  }, [load]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (data && !data.bank_verified) {
      setError("Payout details are pending admin verification.");
      return;
    }
    const rupees = parseFloat(amount);
    if (!Number.isFinite(rupees) || rupees <= 0) {
      setError("Enter a valid amount greater than 0");
      return;
    }
    const paise = Math.round(rupees * 100);
    if (data && paise > data.available_paise) {
      setError(`Amount exceeds available balance (${formatPaise(data.available_paise)})`);
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/vendor/payouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount_paise: paise, note: note.trim() || null }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Failed to submit request");
      setSuccessMsg("Payout request submitted. The admin team will review it shortly.");
      setAmount("");
      setNote("");
      await load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to submit");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="w-6 h-6 text-zinc-400 animate-spin" />
      </div>
    );
  }

  const feeBps = data?.platform_fee_bps ?? 0;
  const hasFee = feeBps > 0;
  const showHistoryFeeCol = hasFee || (data?.requests ?? []).some((r) => r.platform_fee_paise > 0);
  const parsedAmountRupees = parseFloat(amount);
  const parsedGrossPaise =
    amount && Number.isFinite(parsedAmountRupees) && parsedAmountRupees > 0
      ? Math.round(parsedAmountRupees * 100)
      : 0;
  const previewFeePaise = Math.floor((parsedGrossPaise * feeBps) / 10_000);
  const previewNetPaise = parsedGrossPaise - previewFeePaise;

  return (
    <div className="space-y-6">
      {loadError && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm text-red-700">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="px-3 py-1.5 rounded-xl bg-white border border-red-200 text-xs font-semibold text-red-700 hover:bg-red-100 shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Balance summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 p-5">
          <p className="text-sm font-medium text-zinc-500">Lifetime revenue</p>
          <p className="mt-1 text-2xl font-bold text-zinc-900 tabular-nums">
            {formatPaise(data?.gross_revenue_paise ?? 0)}
          </p>
          <p className="mt-1 text-xs text-zinc-400">
            {hasFee ? "Gross collected before platform fees" : "Total collected (online + cash)"}
          </p>
        </div>
        <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 p-5">
          <p className="text-sm font-medium text-zinc-500">Online collection</p>
          <p className="mt-1 text-2xl font-bold text-zinc-900 tabular-nums">{formatPaise(data?.online_collection_paise ?? 0)}</p>
          <p className="mt-1 text-xs text-zinc-400">
            {data?.auto_settled_paise
              ? `${formatPaise(data.auto_settled_paise)} settled to your account automatically by Cashfree`
              : "Eligible for bank payout"}
          </p>
        </div>
        <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 p-5">
          <p className="text-sm font-medium text-zinc-500">Cash collection</p>
          <p className="mt-1 text-2xl font-bold text-emerald-700 tabular-nums">{formatPaise(data?.cash_collection_paise ?? 0)}</p>
          <p className="mt-1 text-xs text-zinc-400">Already collected at your counter</p>
        </div>
        <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 p-5">
          <p className="text-sm font-medium text-zinc-500">Already requested</p>
          <p className="mt-1 text-2xl font-bold text-zinc-900 tabular-nums">
            {formatPaise(data?.already_requested_paise ?? 0)}
          </p>
          <p className="mt-1 text-xs text-zinc-400">Pending, approved, or paid out</p>
        </div>
        <div className="bg-indigo-600 text-white rounded-2xl shadow-sm p-5">
          <p className="text-sm font-medium text-indigo-100">Available to withdraw</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">
            {formatPaise(data?.available_paise ?? 0)}
          </p>
          <p className="mt-1 text-xs text-indigo-100">
            {hasFee ? `After ${(feeBps / 100).toFixed(2)}% platform fee` : "No platform fee"}
          </p>
        </div>
      </div>

      {data?.payouts_on_hold && (
        <div className="bg-red-50 rounded-2xl border border-red-200 p-4 flex items-center gap-2 text-sm text-red-800" role="status">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span className="font-medium">Payouts paused by HIMMER. Contact support to resume them.</span>
        </div>
      )}

      {data && !data.payouts_on_hold && data.available_paise > 0 && (
        <div className="bg-amber-50 rounded-2xl border border-amber-200 p-4 flex flex-wrap items-center gap-3" role="status">
          <Wallet className="w-5 h-5 text-amber-700 shrink-0" />
          <div className="flex-1 min-w-[220px]">
            <p className="text-sm font-semibold text-zinc-900">
              {formatPaise(data.available_paise)} is waiting for you with HIMMER
              {data.held_since && ` since ${new Date(data.held_since).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}`}
            </p>
            <p className="text-xs text-zinc-600 mt-0.5">
              Online orders taken before your payout details were verified are not sent automatically. Withdraw them with a payout request.
            </p>
          </div>
          {data.bank_verified ? (
            <button
              type="button"
              onClick={() => {
                setAmount((data.available_paise / 100).toFixed(2));
                document.getElementById("amount")?.focus();
              }}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold"
            >
              Withdraw all
            </button>
          ) : (
            <Link href="/vendor/bank" className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold">
              {data.has_bank ? "Check payout details" : "Add payout details"}
            </Link>
          )}
        </div>
      )}

      {/* Bank verification gate */}
      {data && (
        <>
          {!data.has_bank ? (
            <div className="bg-white rounded-2xl shadow-sm border border-amber-200 p-5 flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div className="flex-1">
                <p className="text-sm font-semibold text-zinc-900">Add payout details to request payouts</p>
                <p className="text-xs text-zinc-500 mt-1">
                  We need your account and UPI details to route funds. The HIMMER team will verify them
                  within 24 hours.
                </p>
                <Link
                  href="/vendor/bank"
                  className="mt-3 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold"
                >
                  Add payout details
                </Link>
              </div>
            </div>
          ) : !data.bank_verified ? (
            <div className="bg-white rounded-2xl shadow-sm border border-amber-200 p-5 flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div className="flex-1">
                <p className="text-sm font-semibold text-zinc-900">Payout details pending admin verification</p>
                <p className="text-xs text-zinc-500 mt-1">
                  Payouts unlock once the HIMMER team verifies your account details — usually within 24
                  hours of submission.
                </p>
              </div>
            </div>
          ) : (
            <div className="bg-emerald-50 rounded-2xl border border-emerald-200 p-4 flex items-center gap-2 text-sm text-emerald-800">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span className="font-medium">Payout details verified — you can request payouts.</span>
            </div>
          )}
        </>
      )}

      {/* Request form */}
      <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 p-6">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 flex items-center justify-center">
            <Wallet className="w-5 h-5 text-indigo-600" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-zinc-900">Request funds</h2>
            <p className="text-sm text-zinc-500">
              Funds will be transferred to your registered bank account after admin review.
            </p>
          </div>
        </div>

        <form onSubmit={submit} className="space-y-4">
          <div>
            <label htmlFor="amount" className="block text-sm font-medium text-zinc-700 mb-1">
              Amount (INR) <span className="text-red-500">*</span>
            </label>
            <div className="flex items-center gap-2">
              <span className="text-lg text-zinc-500">₹</span>
              <input
                id="amount"
                type="number"
                step="0.01"
                min="1"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                className="flex-1 px-3 py-2 rounded-xl border border-zinc-200 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
              />
              {data && data.available_paise > 0 && (
                <button
                  type="button"
                  onClick={() => setAmount((data.available_paise / 100).toFixed(2))}
                  className="px-3 py-2 rounded-xl border border-zinc-200 text-xs font-medium text-zinc-600 hover:bg-zinc-50"
                >
                  Max
                </button>
              )}
            </div>
            {parsedGrossPaise > 0 && hasFee && (
              <p className="mt-2 text-xs text-zinc-500">
                Platform fee ({(feeBps / 100).toFixed(2)}%):{" "}
                {formatPaise(previewFeePaise)} · Net to you:{" "}
                <span className="font-semibold text-zinc-800">
                  {formatPaise(previewNetPaise)}
                </span>
              </p>
            )}
            {parsedGrossPaise > 0 && !hasFee && (
              <p className="mt-2 text-xs text-zinc-500">
                No platform fee · You receive:{" "}
                <span className="font-semibold text-zinc-800">
                  {formatPaise(parsedGrossPaise)}
                </span>
              </p>
            )}
          </div>

          <div>
            <label htmlFor="note" className="block text-sm font-medium text-zinc-700 mb-1">
              Note <span className="text-xs font-normal text-zinc-400">(optional)</span>
            </label>
            <textarea
              id="note"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Anything the admin should know…"
              className="w-full px-3 py-2 rounded-xl border border-zinc-200 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
            />
          </div>

          {error && (
            <div className="flex items-start gap-2 p-3 bg-red-50 rounded-xl">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <p className="text-sm text-red-700">{error}</p>
            </div>
          )}

          {successMsg && (
            <div className="flex items-start gap-2 p-3 bg-emerald-50 rounded-xl">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <p className="text-sm text-emerald-700">{successMsg}</p>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || !data || data.available_paise <= 0 || !data.bank_verified}
            className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
          >
            {submitting ? "Submitting…" : "Submit payout request"}
          </button>

          {data && !data.bank_verified && (
            <p className="text-xs text-amber-700">
              Requests are locked until your payout details are verified by the admin team.
            </p>
          )}
          {data && data.bank_verified && data.available_paise <= 0 && (
            <p className="text-xs text-zinc-500">
              No withdrawable balance yet. Once customers pay for prints, funds appear here.
            </p>
          )}
        </form>
      </div>

      {/* History */}
      <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 overflow-hidden">
        <div className="px-6 py-4 border-b border-zinc-100">
          <h2 className="text-lg font-semibold text-zinc-900">Payout history</h2>
        </div>
        {(data?.requests ?? []).length === 0 ? (
          <p className="px-6 py-8 text-sm text-zinc-400 text-center">No payout requests yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left border-b border-zinc-100">
                  <th className="px-6 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Requested</th>
                  <th className="px-4 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Amount</th>
                  {showHistoryFeeCol && (
                    <th className="px-4 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Fee</th>
                  )}
                  <th className="px-4 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Net</th>
                  <th className="px-4 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Status</th>
                  <th className="px-6 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Note</th>
                </tr>
              </thead>
              <tbody>
                {data!.requests.map((r) => (
                  <tr key={r.id} className="border-b border-zinc-100 hover:bg-zinc-50 transition-colors">
                    <td className="px-6 py-3 text-zinc-500 text-xs">
                      {new Date(r.created_at).toLocaleString("en-IN", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </td>
                    <td className="px-4 py-3 tabular-nums text-zinc-900 font-medium">{formatPaise(r.amount_paise)}</td>
                    {showHistoryFeeCol && (
                      <td className="px-4 py-3 tabular-nums text-zinc-500">{formatPaise(r.platform_fee_paise)}</td>
                    )}
                    <td className="px-4 py-3 tabular-nums text-zinc-900 font-medium">
                      {formatPaise(r.net_payout_paise)}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={r.status} />
                    </td>
                    <td className="px-6 py-3 text-xs text-zinc-500 max-w-xs">
                      {r.admin_note ? (
                        <div>
                          <span className="font-semibold text-zinc-700">Admin: </span>
                          {r.admin_note}
                        </div>
                      ) : r.note ? (
                        <span className="text-zinc-400 italic">{r.note}</span>
                      ) : (
                        <span className="text-zinc-300">—</span>
                      )}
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
