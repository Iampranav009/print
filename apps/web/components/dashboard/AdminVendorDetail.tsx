"use client";

import { useEffect, useState } from "react";
import { Loader2, PauseCircle, PlayCircle, RefreshCw } from "lucide-react";
import { Modal } from "@/components/vendor/Modal";
import { AdminRevenuePanel, formatPaise } from "./AdminRevenuePanel";
import { AdminTransactions } from "./AdminTransactions";

interface Detail {
  shop: {
    id: string; name: string; location: string | null; status: string; virtual_mode: boolean;
    contact_email: string | null; contact_phone: string | null; created_at: string;
    payouts_on_hold: boolean; payouts_hold_reason: string | null; payouts_held_at: string | null;
  };
  profile: { full_name: string; phone: string; address: string | null } | null;
  bank: {
    account_holder_name: string | null; account_number: string | null; ifsc_code: string | null; bank_name: string | null;
    upi_id: string | null; pan: string | null; verified: boolean;
    cashfree_vendor_id: string | null; cashfree_status: string | null; cashfree_status_reason: string | null;
  } | null;
  balance: {
    gross_revenue_paise: number; online_collection_paise: number; auto_settled_paise: number; cash_collection_paise: number;
    available_paise: number; already_requested_paise: number;
  } | null;
  jobs: { id: string; created_at: string; status: string; price_paise: number; pages: number; copies: number; color: boolean; payment_method: string | null; split_vendor_id: string | null; failure_reason: string | null }[];
  jobs_total: number;
  page: number;
  page_size: number;
}

type Tab = "overview" | "prints" | "transactions";

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <p className="flex justify-between gap-3 text-sm">
      <span className="text-zinc-500">{label}</span>
      <span className="text-zinc-900 text-right break-all">{value ?? "—"}</span>
    </p>
  );
}

export function AdminVendorDetail({ shopId, onClose, onChanged }: { shopId: string; onClose: () => void; onChanged: () => void }) {
  const [data, setData] = useState<Detail | null>(null);
  const [page, setPage] = useState(1);
  const [tab, setTab] = useState<Tab>("overview");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [holdOpen, setHoldOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const [version, setVersion] = useState(0);
  const load = () => setVersion((v) => v + 1);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/admin/vendors/${shopId}?page=${page}`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) setError(body.error ?? "Could not load vendor");
        else {
          setError(null);
          setData(body);
        }
      })
      .catch(() => !cancelled && setError("Could not load vendor"));
    return () => {
      cancelled = true;
    };
  }, [shopId, page, version]);

  const setHold = async (hold: boolean) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/vendors/${shopId}/payouts`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hold, reason: reason.trim() }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Could not update payouts");
      setNotice(body.cashfree?.error ?? (hold ? "Payments to this vendor are on hold." : "Payments to this vendor resumed."));
      setHoldOpen(false);
      setReason("");
      load();
      onChanged();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Could not update payouts");
    } finally {
      setBusy(false);
    }
  };

  const resync = async () => {
    setBusy(true);
    const res = await fetch("/api/admin/vendors/bank", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ shop_id: shopId, resync: true }),
    });
    const body = await res.json().catch(() => ({}));
    setNotice(res.ok ? `Cashfree status: ${body.cashfree_status}` : body.error ?? "Resync failed");
    setBusy(false);
    load();
  };

  const shop = data?.shop;
  const pages = data ? Math.max(1, Math.ceil(data.jobs_total / data.page_size)) : 1;

  return (
    <Modal open onClose={onClose} title={shop ? `${data?.profile?.full_name ?? "Vendor"} · ${shop.name}` : "Vendor"} className="max-w-5xl!">
      <div className="p-6 space-y-5">
        {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
        {!data && !error && <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 text-zinc-400 animate-spin" /></div>}

        {data && shop && (
          <>
            {/* Payment control */}
            <div className={`rounded-2xl border p-4 flex flex-wrap items-center gap-3 ${shop.payouts_on_hold ? "bg-red-50 border-red-200" : "bg-emerald-50 border-emerald-200"}`}>
              <div className="flex-1 min-w-[200px]">
                <p className={`text-sm font-semibold ${shop.payouts_on_hold ? "text-red-800" : "text-emerald-800"}`}>
                  {shop.payouts_on_hold ? "Payments on hold" : "Payments active"}
                </p>
                <p className="text-xs text-zinc-600 mt-0.5">
                  {shop.payouts_on_hold
                    ? `${shop.payouts_hold_reason ?? ""}${shop.payouts_held_at ? ` · since ${new Date(shop.payouts_held_at).toLocaleString("en-IN")}` : ""}`
                    : data.bank?.cashfree_status === "ACTIVE"
                      ? "Online orders settle to this vendor automatically through Cashfree (T+1)."
                      : "Online money stays with HIMMER until a manual payout (Cashfree vendor not active)."}
                </p>
              </div>
              {shop.payouts_on_hold ? (
                <button type="button" disabled={busy} onClick={() => setHold(false)} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold disabled:opacity-50">
                  <PlayCircle className="w-4 h-4" /> Resume payments
                </button>
              ) : (
                <button type="button" disabled={busy} onClick={() => setHoldOpen((v) => !v)} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold disabled:opacity-50">
                  <PauseCircle className="w-4 h-4" /> Hold payments
                </button>
              )}
              {holdOpen && !shop.payouts_on_hold && (
                <div className="w-full flex flex-wrap gap-2">
                  <label htmlFor="hold-reason" className="sr-only">Reason for hold</label>
                  <input
                    id="hold-reason"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Reason (required) — e.g. unusual refund pattern"
                    maxLength={500}
                    className="flex-1 min-w-[240px] px-3 py-2 rounded-xl border border-zinc-200 text-sm bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
                  />
                  <button type="button" disabled={busy || !reason.trim()} onClick={() => setHold(true)} className="px-4 py-2 rounded-xl bg-red-600 text-white text-sm font-semibold disabled:opacity-50">
                    Confirm hold
                  </button>
                </div>
              )}
              {notice && <p className="w-full text-xs text-zinc-700" role="status">{notice}</p>}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="rounded-2xl border border-zinc-100 p-4 space-y-1.5">
                <p className="text-sm font-semibold text-zinc-900 mb-1">Vendor</p>
                <Row label="Name" value={data.profile?.full_name} />
                <Row label="Phone" value={shop.contact_phone ?? data.profile?.phone} />
                <Row label="Email" value={shop.contact_email} />
                <Row label="Location" value={shop.location} />
                <Row label="Shop status" value={`${shop.status}${shop.virtual_mode ? " · test mode" : ""}`} />
                <Row label="Joined" value={new Date(shop.created_at).toLocaleDateString("en-IN")} />
              </div>
              <div className="rounded-2xl border border-zinc-100 p-4 space-y-1.5">
                <div className="flex items-center justify-between mb-1">
                  <p className="text-sm font-semibold text-zinc-900">Payout details</p>
                  {data.bank && (
                    <button type="button" onClick={resync} disabled={busy} className="inline-flex items-center gap-1 text-xs text-indigo-600 hover:text-indigo-800 disabled:opacity-50">
                      <RefreshCw className="w-3 h-3" /> Resync Cashfree
                    </button>
                  )}
                </div>
                {data.bank ? (
                  <>
                    <Row label="Cashfree" value={data.bank.cashfree_status ?? "Not synced"} />
                    {data.bank.cashfree_status_reason && <p className="text-[11px] text-red-600">{data.bank.cashfree_status_reason}</p>}
                    <Row label="Verified" value={data.bank.verified ? "Yes" : "No"} />
                    <Row label="PAN" value={data.bank.pan} />
                    <Row label="UPI" value={data.bank.upi_id} />
                    <Row label="Account" value={data.bank.account_number ? `${data.bank.account_number} · ${data.bank.ifsc_code}` : null} />
                    <Row label="Holder" value={data.bank.account_holder_name} />
                  </>
                ) : (
                  <p className="text-sm text-amber-700">No payout details yet.</p>
                )}
              </div>
              <div className="rounded-2xl border border-zinc-100 p-4 space-y-1.5">
                <p className="text-sm font-semibold text-zinc-900 mb-1">Money</p>
                {data.balance ? (
                  <>
                    <Row label="Lifetime revenue" value={formatPaise(data.balance.gross_revenue_paise)} />
                    <Row label="Auto-settled (Cashfree)" value={formatPaise(data.balance.auto_settled_paise)} />
                    <Row label="Cash at counter" value={formatPaise(data.balance.cash_collection_paise)} />
                    <Row label="Manual payouts requested" value={formatPaise(data.balance.already_requested_paise)} />
                    <Row label="Owed by HIMMER" value={formatPaise(data.balance.available_paise)} />
                  </>
                ) : (
                  <p className="text-sm text-zinc-400">Balance unavailable.</p>
                )}
              </div>
            </div>

            <div className="flex gap-1 border-b border-zinc-200" role="tablist">
              {(["overview", "prints", "transactions"] as Tab[]).map((t) => (
                <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
                  className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px ${tab === t ? "border-indigo-600 text-indigo-700" : "border-transparent text-zinc-500"}`}>
                  {t === "overview" ? "Revenue" : t === "prints" ? "Print history" : "Transactions"}
                </button>
              ))}
            </div>

            {tab === "overview" && <AdminRevenuePanel shopId={shopId} />}
            {tab === "transactions" && <AdminTransactions shopId={shopId} />}
            {tab === "prints" && (
              <div className="space-y-3">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-zinc-500 border-b border-zinc-100">
                        <th className="py-2 pr-3 font-medium">Date</th><th className="py-2 pr-3 font-medium">Status</th>
                        <th className="py-2 pr-3 font-medium">Sheets</th><th className="py-2 pr-3 font-medium">Amount</th>
                        <th className="py-2 pr-3 font-medium">Payment</th><th className="py-2 font-medium">Note</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.jobs.length === 0 ? (
                        <tr><td colSpan={6} className="py-8 text-center text-zinc-400">No prints yet.</td></tr>
                      ) : data.jobs.map((j) => (
                        <tr key={j.id} className="border-b border-zinc-50">
                          <td className="py-2 pr-3 whitespace-nowrap text-zinc-600">{new Date(j.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</td>
                          <td className="py-2 pr-3">{j.status}</td>
                          <td className="py-2 pr-3 tabular-nums">{j.pages * j.copies} {j.color ? "colour" : "B&W"}</td>
                          <td className="py-2 pr-3 tabular-nums">{formatPaise(j.price_paise)}</td>
                          <td className="py-2 pr-3 text-zinc-600">{j.payment_method === "cash" ? "cash" : j.split_vendor_id ? "online · auto" : "online"}</td>
                          <td className="py-2 text-xs text-zinc-400">{j.failure_reason ?? ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex items-center justify-end gap-2 text-xs text-zinc-500">
                  <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="px-3 py-1.5 rounded-lg border border-zinc-200 disabled:opacity-40">Previous</button>
                  <span>Page {page} of {pages}</span>
                  <button type="button" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} className="px-3 py-1.5 rounded-lg border border-zinc-200 disabled:opacity-40">Next</button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
