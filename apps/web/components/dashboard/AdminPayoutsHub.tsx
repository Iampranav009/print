"use client";

import { useState } from "react";
import { AdminRevenuePanel } from "./AdminRevenuePanel";
import { AdminTransactions } from "./AdminTransactions";
import { AdminPayouts } from "./AdminPayouts";

type Tab = "overview" | "settlements" | "requests" | "transactions";

const TABS: { id: Tab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "settlements", label: "Settlements" },
  { id: "requests", label: "Payout requests" },
  { id: "transactions", label: "Transactions" },
];

export function AdminPayoutsHub({ onCountChange }: { onCountChange?: (pending: number) => void }) {
  const [tab, setTab] = useState<Tab>("overview");
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-zinc-900">Payouts</h2>
        <p className="text-sm text-zinc-500 mt-1">Revenue, Cashfree settlements, manual payouts and every transaction.</p>
      </div>
      <div className="flex gap-1 border-b border-zinc-200 overflow-x-auto overflow-y-hidden" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`px-4 py-2 text-sm font-medium whitespace-nowrap border-b-2 -mb-px ${
              tab === t.id ? "border-indigo-600 text-indigo-700" : "border-transparent text-zinc-500 hover:text-zinc-800"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === "overview" && <AdminRevenuePanel />}
      {tab === "settlements" && <AdminTransactions settlement="auto" />}
      {/* Kept mounted-on-demand like before; it also reports the pending badge count. */}
      {tab === "requests" && <AdminPayouts onCountChange={onCountChange} />}
      {tab === "transactions" && <AdminTransactions />}
    </div>
  );
}
