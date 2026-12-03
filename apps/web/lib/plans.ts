// Single source of truth for vendor subscription plans. Change prices and quotas here only.
// Prices are INR paise (29900 = ₹299). "Prints" = paid print JOBS in the current billing period.

export type PlanId = "plus" | "pro";

export interface Plan {
  id: PlanId;
  name: string;
  price_paise: number;
  period_days: number;
  /** Max paid print jobs per billing period; null = unlimited. */
  quota: number | null;
  benefits: string[];
}

export const TRIAL_DAYS = 7;
export const PLAN_PERIOD_DAYS = 30;

export const PLANS: Record<PlanId, Plan> = {
  plus: {
    id: "plus",
    name: "Plus",
    price_paise: 29900,
    period_days: PLAN_PERIOD_DAYS,
    quota: 2000,
    benefits: ["Up to 2,000 prints every month", "Live print queue and payouts", "Email support"],
  },
  pro: {
    id: "pro",
    name: "Pro",
    price_paise: 59900,
    period_days: PLAN_PERIOD_DAYS,
    quota: null,
    benefits: ["Unlimited prints", "Live print queue and payouts", "Priority support"],
  },
};

export const PLAN_LIST: Plan[] = [PLANS.plus, PLANS.pro];

export const isPlanId = (value: unknown): value is PlanId => value === "plus" || value === "pro";
