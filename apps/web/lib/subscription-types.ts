import type { PlanId } from "@/lib/plans";

export type SubscriptionState = "not_started" | "trial" | "paid" | "expired";

export interface SubscriptionSummary {
  shop_id: string;
  plan: "none" | PlanId;
  state: SubscriptionState;
  trial_started_at: string | null;
  trial_ends_at: string | null;
  /** Whole days left, >= 0, only while state === "trial". */
  trial_days_left: number | null;
  plan_period_start: string | null;
  plan_period_end: string | null;
  /** Whole days, only while state === "paid". */
  days_to_renewal: number | null;
  /** Paid print jobs in the current period; quota null = unlimited. */
  usage: { used: number; quota: number | null };
  /** True when state === "not_started". */
  can_start_trial: boolean;
  /** SUBSCRIPTION_ENFORCEMENT === "on". */
  enforcement: boolean;
}

export interface AdminSubscriptionRow extends SubscriptionSummary {
  shop_name: string;
  owner_name: string | null;
  phone: string | null;
  email: string | null;
  created_at: string;
}

export type AdminSubscriptionAction =
  | { action: "extend_trial"; days: number }
  | { action: "reduce_trial"; days: number }
  | { action: "set_trial_end"; endsAt: string }
  | { action: "start_trial"; days?: number }
  | { action: "set_plan"; plan: PlanId; days: number }
  | { action: "cancel_plan" };

export type ReminderChannel = "whatsapp" | "email" | "sms";

export interface AdminSubscriptionsResponse {
  subscriptions: AdminSubscriptionRow[];
  summary: { paid: number; trial: number; expired: number; not_started: number };
}

export interface ReminderResponse {
  channel: ReminderChannel;
  message: string;
  links: { whatsapp: string | null; email: string | null; sms: string | null };
}
