"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, Copy, ExternalLink, Loader2, Mail, MessageCircle, RefreshCw, Smartphone } from "lucide-react";
import { Modal } from "@/components/vendor/Modal";
import { PLAN_LIST, TRIAL_DAYS, type PlanId } from "@/lib/plans";
import type {
  AdminSubscriptionRow,
  AdminSubscriptionsResponse,
  ReminderChannel,
  ReminderResponse,
} from "@/lib/subscription-types";
import {
  ADMIN_FILTERS,
  TONE_CLASS,
  buildAdminAction,
  dateColumn,
  daysChip,
  filterRows,
  formatDate,
  planBadge,
  stateBadge,
  usagePercent,
  usageText,
  usageTone,
  type AdminActionKind,
  type AdminFilter,
  type Tone,
} from "@/components/subscriptions/subscription-ui";

const FILTER_LABELS: Record<AdminFilter, string> = {
  all: "All",
  paid: "Paid",
  trial: "Free trial",
  expired: "Expired",
  not_started: "Not started",
};

const ACTIONS: { kind: AdminActionKind | "reminder"; label: string; hint: string }[] = [
  { kind: "extend_trial", label: "Extend trial", hint: "Add days to the trial end date." },
  { kind: "reduce_trial", label: "Reduce trial", hint: "Remove days. Never goes below now." },
  { kind: "set_trial_end", label: "Set exact end date", hint: "Pick the date and time the trial ends." },
  { kind: "start_trial", label: "Start or reset trial", hint: "Starts a fresh trial from now." },
  { kind: "set_plan", label: "Change plan", hint: "Give Plus or Pro for a number of days, starting now." },
  { kind: "cancel_plan", label: "Cancel plan", hint: "Ends the paid plan immediately." },
  { kind: "reminder", label: "Send reminder", hint: "Prepare a WhatsApp, email or SMS message." },
];

function Pill({ label, tone }: { label: string; tone: Tone }) {
  return (
    <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${TONE_CLASS[tone]}`}>
      {label}
    </span>
  );
}

const inputCls =
  "w-full px-3 py-2 rounded-xl border border-zinc-200 text-sm bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600";
const primaryBtn =
  "inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2";
const ghostBtn =
  "inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl border border-zinc-200 bg-white text-zinc-700 text-sm font-semibold hover:bg-zinc-50 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600";

type View = "menu" | AdminActionKind | "reminder";

function ReminderPanel({ row }: { row: AdminSubscriptionRow }) {
  const [busy, setBusy] = useState<ReminderChannel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ReminderResponse | null>(null);
  const [copied, setCopied] = useState(false);

  const prepare = async (channel: ReminderChannel) => {
    setBusy(channel);
    setError(null);
    setCopied(false);
    try {
      const res = await fetch(`/api/admin/subscriptions/${row.shop_id}/reminder`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not prepare the reminder.");
      setResult(data as ReminderResponse);
    } catch (e) {
      setResult(null);
      setError(e instanceof Error ? e.message : "Could not prepare the reminder.");
    } finally {
      setBusy(null);
    }
  };

  const copy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.message);
      setCopied(true);
    } catch {
      setError("Copy failed. Select the message text and copy it manually.");
    }
  };

  const channels: { id: ReminderChannel; label: string; icon: React.ElementType; missing: boolean; needs: string }[] = [
    { id: "whatsapp", label: "WhatsApp", icon: MessageCircle, missing: !row.phone, needs: "phone number" },
    { id: "email", label: "Email", icon: Mail, missing: !row.email, needs: "email" },
    { id: "sms", label: "SMS", icon: Smartphone, missing: !row.phone, needs: "phone number" },
  ];
  const link = result ? result.links[result.channel] : null;
  const openLabel = result ? channels.find((c) => c.id === result.channel)?.label : "";

  return (
    <div className="space-y-4">
      <p className="text-xs text-zinc-600 bg-zinc-50 border border-zinc-100 rounded-xl p-3">
        Messages are <strong>opened for you to send</strong> from your own WhatsApp, mail app or phone. HIMMER does not send
        anything automatically.
      </p>
      <div className="grid grid-cols-3 gap-2">
        {channels.map(({ id, label, icon: Icon, missing, needs }) => (
          <button
            key={id}
            type="button"
            disabled={missing || busy !== null}
            title={missing ? `No ${needs} on file` : undefined}
            onClick={() => prepare(id)}
            className={ghostBtn + " flex-col !gap-1 !px-2"}
          >
            {busy === id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Icon className="w-4 h-4" />}
            {label}
          </button>
        ))}
      </div>
      {channels.some((c) => c.missing) && (
        <p className="text-xs text-zinc-500">A channel is disabled when the vendor has no phone number or email on file.</p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-700 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          {error}
        </p>
      )}
      {result && (
        <div className="space-y-3">
          <label className="block text-xs font-medium text-zinc-600" htmlFor="reminder-message">
            Message ({openLabel})
          </label>
          <textarea
            id="reminder-message"
            readOnly
            rows={6}
            value={result.message}
            className={inputCls + " resize-none"}
          />
          <div className="flex flex-wrap gap-2">
            {link ? (
              <a href={link} target="_blank" rel="noopener noreferrer" className={primaryBtn}>
                <ExternalLink className="w-4 h-4" />
                Open {openLabel}
              </a>
            ) : (
              <span className="text-xs text-amber-700">No link could be built for this channel.</span>
            )}
            <button type="button" onClick={copy} className={ghostBtn}>
              <Copy className="w-4 h-4" />
              {copied ? "Copied" : "Copy message"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function ActionPanel({
  row,
  kind,
  onDone,
}: {
  row: AdminSubscriptionRow;
  kind: AdminActionKind;
  onDone: (message: string) => void;
}) {
  const [days, setDays] = useState(kind === "set_plan" ? "30" : kind === "start_trial" ? String(TRIAL_DAYS) : "");
  const [endsAt, setEndsAt] = useState("");
  const [plan, setPlan] = useState<PlanId>("plus");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const built = buildAdminAction(kind, { days, endsAt, plan });
    if (!built.ok) {
      setError(built.error);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/subscriptions/${row.shop_id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(built.action),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "The change could not be saved.");
      onDone(`${ACTIONS.find((a) => a.kind === kind)?.label} saved for ${row.shop_name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The change could not be saved.");
      setBusy(false);
    }
  };

  const needsDays = kind === "extend_trial" || kind === "reduce_trial" || kind === "start_trial" || kind === "set_plan";

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-sm text-zinc-600">{ACTIONS.find((a) => a.kind === kind)?.hint}</p>
      {kind === "set_plan" && (
        <fieldset>
          <legend className="text-xs font-medium text-zinc-600 mb-1.5">Plan</legend>
          <div className="grid grid-cols-2 gap-2">
            {PLAN_LIST.map((p) => (
              <label
                key={p.id}
                className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-sm cursor-pointer ${
                  plan === p.id ? "border-indigo-600 bg-indigo-50 text-indigo-900" : "border-zinc-200 text-zinc-700"
                }`}
              >
                <input type="radio" name="plan" value={p.id} checked={plan === p.id} onChange={() => setPlan(p.id)} />
                {p.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {needsDays && (
        <div>
          <label htmlFor="sub-days" className="block text-xs font-medium text-zinc-600 mb-1.5">
            {kind === "set_plan" ? "Days of access (1 to 366)" : kind === "start_trial" ? "Trial length in days (1 to 365)" : "Days (1 to 365)"}
          </label>
          <input
            id="sub-days"
            type="number"
            inputMode="numeric"
            min={1}
            max={kind === "set_plan" ? 366 : 365}
            step={1}
            value={days}
            onChange={(e) => setDays(e.target.value)}
            className={inputCls}
          />
        </div>
      )}
      {kind === "set_trial_end" && (
        <div>
          <label htmlFor="sub-ends" className="block text-xs font-medium text-zinc-600 mb-1.5">
            Trial ends at
          </label>
          <input id="sub-ends" type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} className={inputCls} />
        </div>
      )}
      {kind === "cancel_plan" && (
        <p className="text-sm text-red-700">
          This ends {row.shop_name}&apos;s paid plan right away. It does not refund any payment.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-700 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          {error}
        </p>
      )}
      <button type="submit" disabled={busy} className={primaryBtn + " w-full"}>
        {busy && <Loader2 className="w-4 h-4 animate-spin" />}
        {kind === "cancel_plan" ? "Cancel plan" : "Save"}
      </button>
    </form>
  );
}

export function AdminSubscriptions() {
  const [data, setData] = useState<AdminSubscriptionsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<AdminFilter>("all");
  const [selected, setSelected] = useState<AdminSubscriptionRow | null>(null);
  const [view, setView] = useState<View>("menu");
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/subscriptions");
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Could not load subscriptions.");
      setData(body as AdminSubscriptionsResponse);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load subscriptions.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  const rows = data ? filterRows(data.subscriptions, filter) : [];
  const summary = data?.summary ?? { paid: 0, trial: 0, expired: 0, not_started: 0 };
  const tiles: { label: string; value: number; tone: Tone }[] = [
    { label: "Paid", value: summary.paid, tone: "green" },
    { label: "On free trial", value: summary.trial, tone: "indigo" },
    { label: "Expired", value: summary.expired, tone: "red" },
    { label: "Not started", value: summary.not_started, tone: "zinc" },
  ];
  const enforcementOff = data?.subscriptions.length ? !data.subscriptions[0].enforcement : false;

  const closeModal = () => {
    setSelected(null);
    setView("menu");
  };

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h2 className="text-lg font-semibold text-zinc-900">Subscriptions</h2>
          <p className="text-sm text-zinc-500 mt-1">
            Trial, plan and usage for every vendor. Prints are paid print jobs in the current billing period.
          </p>
        </div>
        <button type="button" onClick={load} disabled={loading} className={ghostBtn}>
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {enforcementOff && (
        <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
          Enforcement is off: shops with an expired plan or full quota can still take prints. Plans and trials are recorded either way.
        </p>
      )}

      <div role="status" aria-live="polite" className={notice ? "text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2" : "sr-only"}>
        {notice}
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {tiles.map((t) => (
          <div key={t.label} className="bg-white rounded-2xl shadow-sm border border-zinc-100 p-4">
            <p className="text-sm font-medium text-zinc-500">{t.label}</p>
            <p className="mt-1 text-3xl font-bold tabular-nums text-zinc-900">{loading && !data ? "–" : t.value}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter subscriptions">
        {ADMIN_FILTERS.map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
            className={`px-3.5 py-1.5 rounded-full text-sm font-medium border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 ${
              filter === f ? "bg-indigo-600 border-indigo-600 text-white" : "bg-white border-zinc-200 text-zinc-700 hover:bg-zinc-50"
            }`}
          >
            {FILTER_LABELS[f]}
          </button>
        ))}
      </div>

      {loading && !data ? (
        <div className="flex justify-center py-16" role="status" aria-label="Loading subscriptions">
          <Loader2 className="w-6 h-6 text-zinc-400 animate-spin" />
        </div>
      ) : error ? (
        <div role="alert" className="bg-white rounded-2xl border border-red-100 p-8 flex flex-col items-center gap-3 text-center">
          <AlertCircle className="w-6 h-6 text-red-600" />
          <p className="text-sm text-zinc-700">{error}</p>
          <button type="button" onClick={load} className={primaryBtn}>
            Try again
          </button>
        </div>
      ) : rows.length === 0 ? (
        <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 p-12 text-center text-sm text-zinc-500">
          {filter === "all" ? "No vendors have claimed a shop yet." : "No vendors in this group."}
        </div>
      ) : (
        <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <caption className="sr-only">Vendor subscriptions</caption>
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-zinc-500 border-b border-zinc-100">
                <th scope="col" className="px-4 py-3 font-medium">Vendor</th>
                <th scope="col" className="px-4 py-3 font-medium">Plan</th>
                <th scope="col" className="px-4 py-3 font-medium">State</th>
                <th scope="col" className="px-4 py-3 font-medium">Time left</th>
                <th scope="col" className="px-4 py-3 font-medium">Renews / ends</th>
                <th scope="col" className="px-4 py-3 font-medium">Prints this period</th>
                <th scope="col" className="px-4 py-3 font-medium"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const chip = daysChip(r);
                const dc = dateColumn(r);
                const pct = usagePercent(r.usage);
                return (
                  <tr key={r.shop_id} className="border-b border-zinc-50 last:border-0 align-middle">
                    <td className="px-4 py-3 max-w-[220px]">
                      <p className="font-semibold text-zinc-900 truncate">{r.shop_name}</p>
                      <p className="text-xs text-zinc-500 truncate">{r.owner_name ?? "Vendor"}{r.phone ? ` · ${r.phone}` : ""}</p>
                    </td>
                    <td className="px-4 py-3"><Pill {...planBadge(r.plan)} /></td>
                    <td className="px-4 py-3"><Pill {...stateBadge(r.state)} /></td>
                    <td className="px-4 py-3">{chip ? <Pill {...chip} /> : <span className="text-zinc-400">—</span>}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-zinc-700">
                      {dc.iso ? (
                        <>
                          <span className="block text-[11px] uppercase tracking-wide text-zinc-500">{dc.caption}</span>
                          {formatDate(dc.iso)}
                        </>
                      ) : (
                        <span className="text-zinc-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className="tabular-nums text-zinc-800">{usageText(r.usage)}</span>
                      {pct !== null && (
                        <div
                          className="mt-1 h-1.5 w-28 rounded-full bg-zinc-100 overflow-hidden"
                          role="progressbar"
                          aria-label={`Prints used by ${r.shop_name}`}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={pct}
                        >
                          <div
                            className={`h-full ${usageTone(r.usage) === "red" ? "bg-red-500" : usageTone(r.usage) === "amber" ? "bg-amber-500" : "bg-emerald-500"}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setNotice(null);
                          setView("menu");
                          setSelected(r);
                        }}
                        aria-label={`Manage subscription for ${r.shop_name}`}
                        className={ghostBtn + " !py-1.5"}
                      >
                        Manage
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={selected !== null}
        onClose={closeModal}
        title={selected ? (view === "menu" ? `Manage ${selected.shop_name}` : ACTIONS.find((a) => a.kind === view)?.label ?? "Manage") : "Manage"}
      >
        {selected && view === "menu" && (
          <ul className="space-y-1.5">
            {ACTIONS.map((a) => (
              <li key={a.kind}>
                <button
                  type="button"
                  onClick={() => setView(a.kind)}
                  className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
                >
                  <span className="block text-sm font-semibold text-zinc-900">{a.label}</span>
                  <span className="block text-xs text-zinc-500">{a.hint}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {selected && view === "reminder" && (
          <>
            <ReminderPanel row={selected} />
            <button type="button" onClick={() => setView("menu")} className="mt-4 text-sm text-indigo-700 font-medium hover:underline">
              Back to actions
            </button>
          </>
        )}
        {selected && view !== "menu" && view !== "reminder" && (
          <>
            <ActionPanel
              key={view}
              row={selected}
              kind={view}
              onDone={(msg) => {
                closeModal();
                setNotice(msg);
                load();
              }}
            />
            <button type="button" onClick={() => setView("menu")} className="mt-4 text-sm text-indigo-700 font-medium hover:underline">
              Back to actions
            </button>
          </>
        )}
      </Modal>
    </div>
  );
}
