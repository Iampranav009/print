"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, Check, RefreshCw } from "lucide-react";
import { PLAN_LIST, TRIAL_DAYS, type PlanId } from "@/lib/plans";
import type { SubscriptionSummary } from "@/lib/subscription-types";
import {
  POLL_INTERVAL_MS,
  TONE_CLASS,
  daysChip,
  formatDate,
  planCards,
  pollDecision,
  stateBadge,
  usagePercent,
  usageText,
  usageTone,
} from "@/components/subscriptions/subscription-ui";

type CashfreeCheckoutResult = { error?: { message?: string }; paymentDetails?: unknown; redirect?: boolean };
type CashfreeFactory = (opts: { mode: "sandbox" | "production" }) => {
  checkout(opts: { paymentSessionId: string; redirectTarget: "_modal" | "_self" }): Promise<CashfreeCheckoutResult>;
};

async function waitForCashfreeSdk(timeoutMs = 8000): Promise<CashfreeFactory> {
  const win = window as unknown as { Cashfree?: CashfreeFactory };
  const deadline = Date.now() + timeoutMs;
  while (typeof win.Cashfree !== "function") {
    if (Date.now() >= deadline) throw new Error("Payment system is still loading. Check your connection and try again.");
    await new Promise((r) => setTimeout(r, 100));
  }
  return win.Cashfree;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Phase = "idle" | "trial" | "checkout" | "confirming";

function headline(s: SubscriptionSummary): { title: string; detail: string } {
  switch (s.state) {
    case "not_started":
      return {
        title: `Start your ${TRIAL_DAYS}-day free trial`,
        detail: `Full Pro access for ${TRIAL_DAYS} days. No payment and no card needed.`,
      };
    case "trial":
      return { title: "Free trial", detail: `Your trial ends on ${formatDate(s.trial_ends_at)}. You have full Pro access until then.` };
    case "paid":
      return {
        title: `${s.plan === "pro" ? "Pro" : "Plus"} plan`,
        detail: `Renews on ${formatDate(s.plan_period_end)}. Paying again before then adds time to the same plan.`,
      };
    case "expired":
      return { title: "Your plan has ended", detail: "Choose Plus or Pro below to keep your shop accepting prints." };
  }
}

export default function VendorPlansPage() {
  const [sub, setSub] = useState<SubscriptionSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [busyPlan, setBusyPlan] = useState<PlanId | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const fetchSub = useCallback(async (): Promise<SubscriptionSummary | null> => {
    const res = await fetch("/api/vendor/subscription", { cache: "no-store" });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? `Could not load your plan (${res.status}).`);
    return (body.subscription as SubscriptionSummary) ?? null;
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const s = await fetchSub();
      if (mounted.current) setSub(s);
    } catch (e) {
      if (mounted.current) setLoadError(e instanceof Error ? e.message : "Could not reach the server.");
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [fetchSub]);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  const startTrial = async () => {
    setPhase("trial");
    setActionError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/vendor/subscription/start-trial", { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 409) await load();
        throw new Error(body.error ?? "Could not start the trial.");
      }
      setSub(body.subscription as SubscriptionSummary);
      setNotice(`Your ${TRIAL_DAYS}-day free trial has started.`);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Could not start the trial.");
    } finally {
      setPhase("idle");
    }
  };

  // Activation happens only in the signed Cashfree webhook; the client callback just starts polling.
  const confirmPayment = async (plan: PlanId, periodEnd: string | null) => {
    setPhase("confirming");
    const started = Date.now();
    for (;;) {
      let s: SubscriptionSummary | null = null;
      try {
        s = await fetchSub();
      } catch {
        // keep polling through transient errors until the timeout
      }
      if (!mounted.current) return;
      const decision = pollDecision(s, { plan, periodEnd }, Date.now() - started);
      if (decision === "paid") {
        setSub(s);
        setNotice("Payment confirmed. Your plan is active.");
        break;
      }
      if (decision === "timeout") {
        setNotice("Your payment is being confirmed. This can take a minute.");
        setTimedOut(true);
        break;
      }
      await sleep(POLL_INTERVAL_MS);
    }
    if (mounted.current) setPhase("idle");
  };

  const choosePlan = async (plan: PlanId) => {
    setBusyPlan(plan);
    setPhase("checkout");
    setActionError(null);
    setNotice(null);
    setTimedOut(false);
    const periodEnd = sub?.plan_period_end ?? null;
    let paid = false;
    try {
      const res = await fetch("/api/vendor/subscription/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Could not start checkout. Please try again.");
      const factory = await waitForCashfreeSdk();
      const cashfree = factory({ mode: body.cashfreeMode === "production" ? "production" : "sandbox" });
      const result = await cashfree.checkout({ paymentSessionId: body.paymentSessionId, redirectTarget: "_modal" });
      if (result.error?.message) throw new Error(result.error.message);
      paid = Boolean(result.paymentDetails || result.redirect);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Payment failed. Please try again.");
    }
    if (paid) await confirmPayment(plan, periodEnd);
    else if (mounted.current) setPhase("idle");
    if (mounted.current) setBusyPlan(null);
  };

  if (loading && !sub) {
    return (
      <div className="flex justify-center py-16" role="status" aria-label="Loading your plan">
        <Loader2 className="w-6 h-6 text-zinc-400 animate-spin" />
      </div>
    );
  }

  if (!sub) {
    return (
      <div role="alert" className="max-w-md mx-auto bg-white rounded-2xl border border-red-100 p-8 text-center space-y-3">
        <AlertCircle className="w-6 h-6 text-red-600 mx-auto" />
        <p className="text-sm text-zinc-700">{loadError ?? "Could not load your plan."}</p>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2"
        >
          Try again
        </button>
      </div>
    );
  }

  const badge = stateBadge(sub.state);
  const chip = daysChip(sub);
  const { title, detail } = headline(sub);
  const pct = usagePercent(sub.usage);
  const busy = phase !== "idle";
  const cards = planCards(PLAN_LIST, sub);

  return (
    <div className="space-y-6">
      <div role="status" aria-live="polite">
        {notice && (
          <p className="flex items-start gap-2 text-sm text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3">
            <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
            <span className="flex-1">{notice}</span>
            {phase === "idle" && timedOut && (
              <button type="button" onClick={() => { setTimedOut(false); load(); }} className="inline-flex items-center gap-1 font-semibold underline">
                <RefreshCw className="w-3.5 h-3.5" /> Check again
              </button>
            )}
          </p>
        )}
      </div>
      {actionError && (
        <p role="alert" className="flex items-start gap-2 text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          {actionError}
        </p>
      )}

      <section aria-labelledby="plan-state" className="bg-white rounded-2xl shadow-sm border border-zinc-100 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="plan-state" className="text-lg font-semibold text-zinc-900">{title}</h2>
          <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${TONE_CLASS[badge.tone]}`}>{badge.label}</span>
          {chip && <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${TONE_CLASS[chip.tone]}`}>{chip.label}</span>}
        </div>
        <p className="text-sm text-zinc-600">{detail}</p>

        <div>
          <div className="flex items-center justify-between text-sm">
            <span className="font-medium text-zinc-700">Prints this period</span>
            <span className="tabular-nums text-zinc-900 font-semibold">{usageText(sub.usage)}</span>
          </div>
          {pct !== null && (
            <div
              className="mt-2 h-2 rounded-full bg-zinc-100 overflow-hidden"
              role="progressbar"
              aria-label="Prints used this period"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
            >
              <div
                className={`h-full ${usageTone(sub.usage) === "red" ? "bg-red-500" : usageTone(sub.usage) === "amber" ? "bg-amber-500" : "bg-emerald-500"}`}
                style={{ width: `${pct}%` }}
              />
            </div>
          )}
          <p className="mt-1.5 text-xs text-zinc-500">A print is one paid print job in the current billing period.</p>
        </div>

        {sub.can_start_trial && (
          <button
            type="button"
            onClick={startTrial}
            disabled={busy}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2"
          >
            {phase === "trial" && <Loader2 className="w-4 h-4 animate-spin" />}
            Start {TRIAL_DAYS}-day free trial
          </button>
        )}
      </section>

      <section aria-labelledby="plans-heading" className="space-y-3">
        <h2 id="plans-heading" className="text-base font-semibold text-zinc-900">Choose a plan</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {cards.map(({ plan, priceLabel, quotaLabel, isCurrent, cta }) => (
            <article
              key={plan.id}
              className={`bg-white rounded-2xl border p-5 sm:p-6 flex flex-col ${isCurrent ? "border-indigo-600 ring-1 ring-indigo-600" : "border-zinc-100 shadow-sm"}`}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-semibold text-zinc-900">{plan.name}</h3>
                {isCurrent && <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${TONE_CLASS.indigo}`}>Current plan</span>}
              </div>
              <p className="mt-2 flex items-baseline gap-1">
                <span className="text-4xl font-bold tracking-tight text-zinc-900">{priceLabel}</span>
                <span className="text-sm text-zinc-500">per month</span>
              </p>
              <p className="mt-1 text-sm font-medium text-zinc-700">{quotaLabel} · {plan.period_days}-day plan period</p>
              <ul className="mt-4 space-y-2 text-sm text-zinc-700 flex-1">
                {plan.benefits.map((b) => (
                  <li key={b} className="flex items-start gap-2">
                    <Check className="w-4 h-4 mt-0.5 text-emerald-600 shrink-0" aria-hidden="true" />
                    {b}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                onClick={() => choosePlan(plan.id)}
                disabled={busy}
                aria-label={`${cta}, ${priceLabel} per month`}
                className="mt-5 inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2"
              >
                {busyPlan === plan.id && <Loader2 className="w-4 h-4 animate-spin" />}
                {busyPlan === plan.id && phase === "confirming" ? "Confirming payment…" : cta}
              </button>
            </article>
          ))}
        </div>
        <p className="text-xs text-zinc-500">
          Pay online through Cashfree. Your plan is activated only after our payment partner confirms the payment, which can take up to a minute.
        </p>
      </section>
    </div>
  );
}
