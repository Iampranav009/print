// Pure UI logic for vendor subscriptions (admin table, vendor plans page, banner). No I/O, no React.
import { PLANS, type Plan, type PlanId } from "@/lib/plans";
import type {
  AdminSubscriptionAction,
  SubscriptionState,
  SubscriptionSummary,
} from "@/lib/subscription-types";

export type Tone = "green" | "indigo" | "amber" | "red" | "zinc";

export const TONE_CLASS: Record<Tone, string> = {
  green: "bg-emerald-100 text-emerald-800",
  indigo: "bg-indigo-100 text-indigo-800",
  amber: "bg-amber-100 text-amber-900",
  red: "bg-red-100 text-red-800",
  zinc: "bg-zinc-100 text-zinc-700",
};

const STATE_BADGES: Record<SubscriptionState, { label: string; tone: Tone }> = {
  paid: { label: "Paid", tone: "green" },
  trial: { label: "Free trial", tone: "indigo" },
  expired: { label: "Expired", tone: "red" },
  not_started: { label: "Not started", tone: "zinc" },
};

export const stateBadge = (state: SubscriptionState) => STATE_BADGES[state];

export const planBadge = (plan: SubscriptionSummary["plan"]): { label: string; tone: Tone } =>
  plan === "none" ? { label: "No plan", tone: "zinc" } : { label: PLANS[plan].name, tone: plan === "pro" ? "indigo" : "green" };

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;

/** "N days left" chip: amber at <= 3 days, red when expired, nothing before the trial starts. */
export function daysChip(s: Pick<SubscriptionSummary, "state" | "trial_days_left" | "days_to_renewal">): { label: string; tone: Tone } | null {
  if (s.state === "expired") return { label: "Expired", tone: "red" };
  const days = s.state === "trial" ? s.trial_days_left : s.state === "paid" ? s.days_to_renewal : null;
  if (days === null || days === undefined) return null;
  const label = days <= 0 ? "Ends today" : `${plural(days, "day")} left`;
  return { label, tone: days <= 3 ? "amber" : "zinc" };
}

export const formatInr = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/** Which date the admin table shows in the "Renews / ends" column, and what it means. */
export function dateColumn(s: Pick<SubscriptionSummary, "state" | "trial_ends_at" | "plan_period_end">): { caption: string; iso: string | null } {
  switch (s.state) {
    case "paid": return { caption: "Renews", iso: s.plan_period_end };
    case "trial": return { caption: "Trial ends", iso: s.trial_ends_at };
    case "expired": return { caption: "Ended", iso: s.plan_period_end ?? s.trial_ends_at };
    default: return { caption: "", iso: null };
  }
}

export const BANNER_QUOTA_THRESHOLD = 0.8;

export function usageText(u: SubscriptionSummary["usage"]): string {
  return `${u.used.toLocaleString("en-IN")} / ${u.quota === null ? "Unlimited" : u.quota.toLocaleString("en-IN")}`;
}

/** 0..100 for a progress bar; null when there is no quota. */
export function usagePercent(u: SubscriptionSummary["usage"]): number | null {
  if (u.quota === null || u.quota <= 0) return null;
  return Math.min(100, Math.round((u.used / u.quota) * 100));
}

export function usageTone(u: SubscriptionSummary["usage"]): Tone {
  if (u.quota === null || u.quota <= 0) return "zinc";
  const ratio = u.used / u.quota; // exact, so it agrees with the banner threshold
  return ratio >= 1 ? "red" : ratio >= BANNER_QUOTA_THRESHOLD ? "amber" : "green";
}


export interface BannerInfo {
  kind: "trial_ending" | "expired" | "quota_near" | "quota_reached";
  tone: "amber" | "red";
  message: string;
}

/** Slim vendor banner: null when everything is healthy. */
export function bannerFor(s: SubscriptionSummary | null): BannerInfo | null {
  if (!s) return null;
  if (s.state === "expired") {
    return { kind: "expired", tone: "red", message: "Your plan has ended. Choose Plus or Pro to keep your shop accepting prints." };
  }
  if (s.state === "trial" && s.trial_days_left !== null && s.trial_days_left <= 3) {
    const when = s.trial_days_left <= 0 ? "today" : `in ${plural(s.trial_days_left, "day")}`;
    return { kind: "trial_ending", tone: "amber", message: `Your free trial ends ${when}. Choose a plan to keep going.` };
  }
  if (s.state === "paid" && s.usage.quota !== null && s.usage.quota > 0) {
    if (s.usage.used >= s.usage.quota) {
      return { kind: "quota_reached", tone: "red", message: `You have used all ${s.usage.quota.toLocaleString("en-IN")} prints in this period. Upgrade to Pro for unlimited prints.` };
    }
    if (s.usage.used / s.usage.quota >= BANNER_QUOTA_THRESHOLD) {
      return { kind: "quota_near", tone: "amber", message: `You have used ${usageText(s.usage).split(" / ")[0]} of ${s.usage.quota.toLocaleString("en-IN")} prints this period.` };
    }
  }
  return null;
}

// ---- vendor plan cards ----

export interface PlanCardData {
  plan: Plan;
  priceLabel: string;
  quotaLabel: string;
  isCurrent: boolean;
  cta: string;
}

export function planCards(plans: Plan[], s: SubscriptionSummary | null): PlanCardData[] {
  return plans.map((plan) => {
    const isCurrent = s?.state === "paid" && s.plan === plan.id;
    return {
      plan,
      priceLabel: formatInr(plan.price_paise),
      quotaLabel: plan.quota === null ? "Unlimited prints" : `Up to ${plan.quota.toLocaleString("en-IN")} prints`,
      isCurrent,
      cta: isCurrent ? `Renew ${plan.name}` : `Choose ${plan.name}`,
    };
  });
}

// ---- checkout polling ----

export const POLL_INTERVAL_MS = 3000;
export const POLL_TIMEOUT_MS = 60_000;

export interface PollBaseline {
  plan: PlanId;
  /** plan_period_end before checkout (null if no active plan) */
  periodEnd: string | null;
}

/**
 * Stop condition for the post-payment poll. Activation comes only from the webhook, so we wait until the
 * shop is paid on the chosen plan AND the period end moved (covers renewals of an already-paid plan).
 */
export function pollDecision(
  s: SubscriptionSummary | null,
  baseline: PollBaseline,
  elapsedMs: number
): "paid" | "continue" | "timeout" {
  if (s && s.state === "paid" && s.plan === baseline.plan && s.plan_period_end !== baseline.periodEnd) return "paid";
  return elapsedMs >= POLL_TIMEOUT_MS ? "timeout" : "continue";
}

// ---- admin action forms ----

export type AdminActionKind =
  | "extend_trial"
  | "reduce_trial"
  | "set_trial_end"
  | "start_trial"
  | "set_plan"
  | "cancel_plan";

export interface AdminActionForm {
  days: string;
  endsAt: string; // value of <input type="datetime-local"> or a date
  plan: PlanId;
}

export type BuildResult = { ok: true; action: AdminSubscriptionAction } | { ok: false; error: string };

const parseDays = (raw: string, max: number): number | null => {
  const n = Number(raw);
  return raw.trim() !== "" && Number.isInteger(n) && n >= 1 && n <= max ? n : null;
}

export function buildAdminAction(kind: AdminActionKind, form: AdminActionForm, now: Date = new Date()): BuildResult {
  switch (kind) {
    case "extend_trial":
    case "reduce_trial": {
      const days = parseDays(form.days, 365);
      return days === null ? { ok: false, error: "Enter a whole number of days from 1 to 365." } : { ok: true, action: { action: kind, days } };
    }
    case "start_trial": {
      if (form.days.trim() === "") return { ok: true, action: { action: "start_trial" } };
      const days = parseDays(form.days, 365);
      return days === null ? { ok: false, error: "Enter a whole number of days from 1 to 365." } : { ok: true, action: { action: "start_trial", days } };
    }
    case "set_trial_end": {
      const d = new Date(form.endsAt);
      if (!form.endsAt || Number.isNaN(d.getTime())) return { ok: false, error: "Pick an end date and time." };
      if (d.getTime() <= now.getTime()) return { ok: false, error: "The end date must be in the future." };
      return { ok: true, action: { action: "set_trial_end", endsAt: d.toISOString() } };
    }
    case "set_plan": {
      const days = parseDays(form.days, 366);
      return days === null ? { ok: false, error: "Enter a whole number of days from 1 to 366." } : { ok: true, action: { action: "set_plan", plan: form.plan, days } };
    }
    case "cancel_plan":
      return { ok: true, action: { action: "cancel_plan" } };
  }
}

export const ADMIN_FILTERS = ["all", "paid", "trial", "expired", "not_started"] as const;
export type AdminFilter = (typeof ADMIN_FILTERS)[number];

export const filterRows = <T extends { state: SubscriptionState }>(rows: T[], f: AdminFilter): T[] =>
  f === "all" ? rows : rows.filter((r) => r.state === f);
