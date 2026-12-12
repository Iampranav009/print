// Vendor subscription logic. The pure parts (getEntitlement, planAdminAction, message/link builders)
// do no I/O. Enforcement (blocking jobs) is OFF unless SUBSCRIPTION_ENFORCEMENT=on.

import type { SupabaseClient } from "@supabase/supabase-js";
import { PLANS, TRIAL_DAYS, isPlanId, type PlanId } from "@/lib/plans";
import type {
  AdminSubscriptionAction,
  ReminderChannel,
  SubscriptionState,
  SubscriptionSummary,
} from "@/lib/subscription-types";

export const DAY_MS = 86_400_000;
/** Job statuses that count as a "print" against the quota (same set the payout code treats as paid). */
export const PAID_JOB_STATUSES = ["paid", "dispatched", "printing", "awaiting_release", "released", "printed"];
export const QUOTA_WARNING_RATIO = 0.8;

export interface ShopSubscriptionFields {
  plan: string | null;
  trial_started_at: string | null;
  trial_ends_at: string | null;
  plan_period_start: string | null;
  plan_period_end: string | null;
}

export const SHOP_SUBSCRIPTION_COLUMNS =
  "plan, trial_started_at, trial_ends_at, plan_period_start, plan_period_end";

export interface Entitlement {
  state: SubscriptionState;
  plan: "none" | PlanId;
  trialDaysLeft: number | null;
  periodEnd: string | null;
  daysToRenewal: number | null;
  /** Max paid jobs per period; null = unlimited. */
  quota: number | null;
  /** Where usage should be counted from (ISO), or null when there is no active period/trial. */
  usageSince: string | null;
  canAcceptJobs: (usedInPeriod: number) => boolean;
}

export function isEnforcementOn(): boolean {
  return process.env.SUBSCRIPTION_ENFORCEMENT === "on";
}

const ms = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
};

/** Whole days remaining, rounded up, never negative. */
export const daysLeft = (endMs: number, nowMs: number) => Math.max(0, Math.ceil((endMs - nowMs) / DAY_MS));

export function getEntitlement(shop: ShopSubscriptionFields, now: Date = new Date()): Entitlement {
  const nowMs = now.getTime();
  const plan: "none" | PlanId = isPlanId(shop.plan) ? shop.plan : "none";
  const periodEndMs = ms(shop.plan_period_end);
  const trialEndMs = ms(shop.trial_ends_at);

  let state: SubscriptionState;
  if (plan !== "none" && periodEndMs !== null && periodEndMs > nowMs) state = "paid";
  else if (trialEndMs !== null && trialEndMs > nowMs) state = "trial";
  else if (shop.trial_started_at === null && plan === "none") state = "not_started";
  else state = "expired";

  const quota = state === "paid" && plan !== "none" ? PLANS[plan].quota : null;
  const usageSince =
    state === "paid" ? shop.plan_period_start : state === "trial" ? shop.trial_started_at : null;

  return {
    state,
    plan,
    trialDaysLeft: state === "trial" && trialEndMs !== null ? daysLeft(trialEndMs, nowMs) : null,
    periodEnd: shop.plan_period_end,
    daysToRenewal: state === "paid" && periodEndMs !== null ? daysLeft(periodEndMs, nowMs) : null,
    quota,
    usageSince,
    canAcceptJobs: (used) => {
      if (state === "expired") return false;
      return quota === null || used < quota;
    },
  };
}

export function buildSummary(
  shopId: string,
  shop: ShopSubscriptionFields,
  used: number,
  now: Date = new Date()
): SubscriptionSummary {
  const e = getEntitlement(shop, now);
  return {
    shop_id: shopId,
    plan: e.plan,
    state: e.state,
    trial_started_at: shop.trial_started_at,
    trial_ends_at: shop.trial_ends_at,
    trial_days_left: e.trialDaysLeft,
    plan_period_start: shop.plan_period_start,
    plan_period_end: shop.plan_period_end,
    days_to_renewal: e.daysToRenewal,
    usage: { used, quota: e.quota },
    can_start_trial: e.state === "not_started",
    enforcement: isEnforcementOn(),
  };
}

/** Paid print jobs created since `since`. 0 when there is no period to count in. */
export async function countUsage(supabase: SupabaseClient, shopId: string, since: string | null): Promise<number> {
  if (!since) return 0;
  const { count, error } = await supabase
    .from("print_jobs")
    .select("id", { count: "exact", head: true })
    .eq("shop_id", shopId)
    .gte("created_at", since)
    .in("status", PAID_JOB_STATUSES);
  if (error) throw new Error("Could not count print usage");
  return count ?? 0;
}

/** countUsage for many shops in one query (count_paid_usage RPC). Map of shop id -> count; shops with no period count 0. */
export async function countUsageMany(
  supabase: SupabaseClient,
  shops: { id: string; since: string | null }[]
): Promise<Map<string, number>> {
  const counted = shops.filter((s) => s.since);
  const result = new Map(shops.map((s) => [s.id, 0]));
  if (!counted.length) return result;
  const { data, error } = await supabase.rpc("count_paid_usage", {
    p_shop_ids: counted.map((s) => s.id),
    p_since: counted.map((s) => s.since),
    p_statuses: PAID_JOB_STATUSES,
  });
  if (error) throw new Error("Could not count print usage");
  for (const row of (data ?? []) as { shop_id: string; used: number | string }[]) {
    result.set(row.shop_id, Number(row.used));
  }
  return result;
}

export async function getShopSubscription(
  supabase: SupabaseClient,
  shopId: string,
  now: Date = new Date()
): Promise<SubscriptionSummary> {
  const { data: shop, error } = await supabase
    .from("shops")
    .select(SHOP_SUBSCRIPTION_COLUMNS)
    .eq("id", shopId)
    .maybeSingle();
  if (error || !shop) throw new Error("Shop not found");
  const fields = shop as ShopSubscriptionFields;
  const used = await countUsage(supabase, shopId, getEntitlement(fields, now).usageSince);
  return buildSummary(shopId, fields, used, now);
}

export type AcceptingCode = "SHOP_SUBSCRIPTION_INACTIVE" | "SHOP_QUOTA_REACHED";

/** Always accepting while enforcement is off. Fails open if the subscription cannot be read (never lock a shop out on a DB blip). */
export async function checkShopAcceptingJobs(
  supabase: SupabaseClient,
  shopId: string
): Promise<{ accepting: boolean; code?: AcceptingCode; reason?: string }> {
  if (!isEnforcementOn()) return { accepting: true };
  let sub: SubscriptionSummary;
  try {
    sub = await getShopSubscription(supabase, shopId);
  } catch (err) {
    console.error("[subscription] check failed, allowing job:", err);
    return { accepting: true };
  }
  if (sub.state === "expired") {
    return {
      accepting: false,
      code: "SHOP_SUBSCRIPTION_INACTIVE",
      reason: "This shop is not accepting prints right now.",
    };
  }
  if (sub.usage.quota !== null && sub.usage.used >= sub.usage.quota) {
    return {
      accepting: false,
      code: "SHOP_QUOTA_REACHED",
      reason: "This shop has reached its monthly print limit. Please try again later.",
    };
  }
  return { accepting: true };
}

// ---------- Admin actions (pure) ----------

export interface SubscriptionPatch {
  plan?: "none" | PlanId;
  trial_started_at?: string | null;
  trial_ends_at?: string | null;
  plan_period_start?: string | null;
  plan_period_end?: string | null;
}

export type AdminActionResult =
  | { ok: true; patch: SubscriptionPatch; kind: "trial_started" | "trial_changed" | "plan_set" }
  | { ok: false; error: string };

const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

/** Validates an untrusted admin body and computes the shop columns to write. */
export function planAdminAction(
  shop: ShopSubscriptionFields,
  body: unknown,
  now: Date = new Date()
): AdminActionResult {
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const addDays = (fromMs: number, days: number) => new Date(fromMs + days * DAY_MS).toISOString();
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const trialEndMs = ms(shop.trial_ends_at);

  switch (b.action as AdminSubscriptionAction["action"]) {
    case "extend_trial": {
      if (!isInt(b.days, 1, 365)) return { ok: false, error: "days must be an integer from 1 to 365" };
      const base = Math.max(trialEndMs ?? nowMs, nowMs);
      return {
        ok: true,
        kind: "trial_changed",
        patch: { trial_started_at: shop.trial_started_at ?? nowIso, trial_ends_at: addDays(base, b.days) },
      };
    }
    case "reduce_trial": {
      if (!isInt(b.days, 1, 365)) return { ok: false, error: "days must be an integer from 1 to 365" };
      if (trialEndMs === null || trialEndMs <= nowMs) return { ok: false, error: "There is no active trial to reduce" };
      // Never below now: the trial just ends immediately instead.
      return { ok: true, kind: "trial_changed", patch: { trial_ends_at: new Date(Math.max(nowMs, trialEndMs - b.days * DAY_MS)).toISOString() } };
    }
    case "set_trial_end": {
      const t = typeof b.endsAt === "string" ? Date.parse(b.endsAt) : NaN;
      if (Number.isNaN(t)) return { ok: false, error: "endsAt must be a valid ISO date" };
      if (t <= nowMs) return { ok: false, error: "endsAt must be in the future" };
      return {
        ok: true,
        kind: "trial_changed",
        patch: { trial_started_at: shop.trial_started_at ?? nowIso, trial_ends_at: new Date(t).toISOString() },
      };
    }
    case "start_trial": {
      const days = b.days === undefined ? TRIAL_DAYS : b.days;
      if (!isInt(days, 1, 365)) return { ok: false, error: "days must be an integer from 1 to 365" };
      return { ok: true, kind: "trial_started", patch: { trial_started_at: nowIso, trial_ends_at: addDays(nowMs, days) } };
    }
    case "set_plan": {
      if (!isPlanId(b.plan)) return { ok: false, error: "plan must be plus or pro" };
      if (!isInt(b.days, 1, 366)) return { ok: false, error: "days must be an integer from 1 to 366" };
      return { ok: true, kind: "plan_set", patch: { plan: b.plan, plan_period_start: nowIso, plan_period_end: addDays(nowMs, b.days) } };
    }
    case "cancel_plan": {
      if (!isPlanId(shop.plan)) return { ok: false, error: "This shop has no plan to cancel" };
      // Keep the plan name for history; ending the period now makes it lapse.
      return { ok: true, kind: "plan_set", patch: { plan_period_end: nowIso } };
    }
    default:
      return { ok: false, error: "Unknown action" };
  }
}

// ---------- Reminder text and links (nothing is ever sent) ----------

export function plansUrl(): string {
  return `${(process.env.NEXT_PUBLIC_APP_URL || "https://himmer.in").replace(/\/+$/, "")}/vendor/plans`;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function buildReminderMessage(input: {
  shopName: string;
  sub: Pick<SubscriptionSummary, "state" | "plan" | "trial_days_left" | "days_to_renewal" | "usage">;
  url?: string;
}): string {
  const { shopName, sub } = input;
  const url = input.url ?? plansUrl();
  const hi = `Hi ${shopName},`;
  const { used, quota } = sub.usage;
  const planName = sub.plan !== "none" ? PLANS[sub.plan].name : "";
  switch (sub.state) {
    case "trial":
      return `${hi} your HIMMER free trial ends in ${plural(sub.trial_days_left ?? 0, "day")}. Choose Plus or Pro to keep accepting prints: ${url}`;
    case "expired":
      return `${hi} your HIMMER plan has ended, so your shop is not accepting prints. Choose Plus or Pro to start again: ${url}`;
    case "paid":
      if (quota !== null && used >= quota * QUOTA_WARNING_RATIO) {
        return `${hi} you have used ${used.toLocaleString("en-IN")} of ${quota.toLocaleString("en-IN")} prints on your ${planName} plan. Upgrade to Pro for unlimited prints: ${url}`;
      }
      return `${hi} your HIMMER ${planName} plan renews in ${plural(sub.days_to_renewal ?? 0, "day")}. Manage your plan: ${url}`;
    default:
      return `${hi} start your 7-day free trial on HIMMER, no payment needed: ${url}`;
  }
}

/** Digits with country code (India default), or null if it does not look like a phone number. */
export function normalizePhone(raw: string | null | undefined): string | null {
  let d = (raw ?? "").replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  if (d.length === 10) d = `91${d}`;
  return d.length >= 11 && d.length <= 15 ? d : null;
}

const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

export function buildReminderLinks(
  phone: string | null | undefined,
  email: string | null | undefined,
  message: string,
  subject = "Your HIMMER plan"
): { whatsapp: string | null; email: string | null; sms: string | null } {
  const digits = normalizePhone(phone);
  const mail = email?.trim() ?? "";
  return {
    whatsapp: digits ? `https://wa.me/${digits}?text=${encodeURIComponent(message)}` : null,
    email: EMAIL_RE.test(mail)
      ? `mailto:${mail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}`
      : null,
    sms: digits ? `sms:+${digits}?body=${encodeURIComponent(message)}` : null,
  };
}

export const REMINDER_CHANNELS: ReminderChannel[] = ["whatsapp", "email", "sms"];
