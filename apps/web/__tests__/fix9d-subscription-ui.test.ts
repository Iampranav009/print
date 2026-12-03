import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PLAN_LIST } from "@/lib/plans";
import type { SubscriptionSummary } from "@/lib/subscription-types";
import {
  bannerFor,
  buildAdminAction,
  dateColumn,
  daysChip,
  filterRows,
  planBadge,
  planCards,
  pollDecision,
  stateBadge,
  usagePercent,
  usageText,
  usageTone,
  POLL_TIMEOUT_MS,
} from "@/components/subscriptions/subscription-ui";

const base: SubscriptionSummary = {
  shop_id: "s1",
  plan: "none",
  state: "not_started",
  trial_started_at: null,
  trial_ends_at: null,
  trial_days_left: null,
  plan_period_start: null,
  plan_period_end: null,
  days_to_renewal: null,
  usage: { used: 0, quota: null },
  can_start_trial: true,
  enforcement: false,
};
const sub = (o: Partial<SubscriptionSummary>): SubscriptionSummary => ({ ...base, ...o });
const form = { days: "", endsAt: "", plan: "plus" as const };

describe("badges and chips", () => {
  it("maps every state to a badge", () => {
    expect(stateBadge("paid")).toEqual({ label: "Paid", tone: "green" });
    expect(stateBadge("trial").label).toBe("Free trial");
    expect(stateBadge("expired").tone).toBe("red");
    expect(stateBadge("not_started").label).toBe("Not started");
    expect(planBadge("none").label).toBe("No plan");
    expect(planBadge("pro").label).toBe("Pro");
  });

  it("days chip: amber at <=3, neutral above, red when expired, none before trial", () => {
    expect(daysChip(sub({ state: "trial", trial_days_left: 7 }))).toEqual({ label: "7 days left", tone: "zinc" });
    expect(daysChip(sub({ state: "trial", trial_days_left: 4 }))?.tone).toBe("zinc");
    expect(daysChip(sub({ state: "trial", trial_days_left: 3 }))?.tone).toBe("amber");
    expect(daysChip(sub({ state: "trial", trial_days_left: 1 }))).toEqual({ label: "1 day left", tone: "amber" });
    expect(daysChip(sub({ state: "trial", trial_days_left: 0 }))).toEqual({ label: "Ends today", tone: "amber" });
    expect(daysChip(sub({ state: "paid", days_to_renewal: 20 }))?.label).toBe("20 days left");
    expect(daysChip(sub({ state: "paid", days_to_renewal: 2 }))?.tone).toBe("amber");
    expect(daysChip(sub({ state: "expired" }))).toEqual({ label: "Expired", tone: "red" });
    expect(daysChip(sub({ state: "not_started" }))).toBeNull();
  });

  it("date column labels per state", () => {
    expect(dateColumn(sub({ state: "paid", plan_period_end: "2027-01-01T00:00:00Z" }))).toEqual({ caption: "Renews", iso: "2027-01-01T00:00:00Z" });
    expect(dateColumn(sub({ state: "trial", trial_ends_at: "2027-01-02T00:00:00Z" })).caption).toBe("Trial ends");
    expect(dateColumn(sub({ state: "expired", plan_period_end: null, trial_ends_at: "2026-12-01T00:00:00Z" })).iso).toBe("2026-12-01T00:00:00Z");
    expect(dateColumn(sub({ state: "not_started" })).iso).toBeNull();
  });
});

describe("usage", () => {
  it("formats usage and tone", () => {
    expect(usageText({ used: 1500, quota: 2000 })).toBe("1,500 / 2,000");
    expect(usageText({ used: 12, quota: null })).toBe("12 / Unlimited");
    expect(usagePercent({ used: 12, quota: null })).toBeNull();
    expect(usagePercent({ used: 2500, quota: 2000 })).toBe(100);
    expect(usageTone({ used: 1599, quota: 2000 })).toBe("green");
    expect(usageTone({ used: 1600, quota: 2000 })).toBe("amber");
    expect(usageTone({ used: 2000, quota: 2000 })).toBe("red");
  });
});

describe("vendor banner", () => {
  it("is hidden when healthy or unknown", () => {
    expect(bannerFor(null)).toBeNull();
    expect(bannerFor(sub({ state: "not_started" }))).toBeNull();
    expect(bannerFor(sub({ state: "trial", trial_days_left: 4 }))).toBeNull();
    expect(bannerFor(sub({ state: "paid", plan: "pro", usage: { used: 99999, quota: null } }))).toBeNull();
    expect(bannerFor(sub({ state: "paid", plan: "plus", usage: { used: 1599, quota: 2000 } }))).toBeNull();
  });

  it("shows for trial ending, expired and Plus quota", () => {
    expect(bannerFor(sub({ state: "trial", trial_days_left: 3 }))?.kind).toBe("trial_ending");
    expect(bannerFor(sub({ state: "trial", trial_days_left: 0 }))?.message).toContain("today");
    expect(bannerFor(sub({ state: "expired" }))).toMatchObject({ kind: "expired", tone: "red" });
    expect(bannerFor(sub({ state: "paid", plan: "plus", usage: { used: 1600, quota: 2000 } }))?.kind).toBe("quota_near");
    expect(bannerFor(sub({ state: "paid", plan: "plus", usage: { used: 2000, quota: 2000 } }))).toMatchObject({ kind: "quota_reached", tone: "red" });
  });
});

describe("plan cards", () => {
  it("builds Plus and Pro from PLAN_LIST", () => {
    const cards = planCards(PLAN_LIST, base);
    expect(cards.map((c) => c.plan.id)).toEqual(["plus", "pro"]);
    expect(cards[0]).toMatchObject({ priceLabel: "₹299", quotaLabel: "Up to 2,000 prints", cta: "Choose Plus", isCurrent: false });
    expect(cards[1]).toMatchObject({ priceLabel: "₹599", quotaLabel: "Unlimited prints", cta: "Choose Pro" });
  });

  it("marks the active paid plan as current and offers renewal", () => {
    const cards = planCards(PLAN_LIST, sub({ state: "paid", plan: "plus" }));
    expect(cards[0]).toMatchObject({ isCurrent: true, cta: "Renew Plus" });
    expect(cards[1].isCurrent).toBe(false);
    // an expired plan is not "current"
    expect(planCards(PLAN_LIST, sub({ state: "expired", plan: "plus" }))[0].isCurrent).toBe(false);
  });
});

describe("checkout polling", () => {
  const baseline = { plan: "pro" as const, periodEnd: null };
  it("never trusts anything but a paid state on the chosen plan with a moved period end", () => {
    expect(pollDecision(null, baseline, 0)).toBe("continue");
    expect(pollDecision(sub({ state: "trial" }), baseline, 1000)).toBe("continue");
    expect(pollDecision(sub({ state: "paid", plan: "plus", plan_period_end: "2027-01-01" }), baseline, 1000)).toBe("continue");
    expect(pollDecision(sub({ state: "paid", plan: "pro", plan_period_end: "2027-01-01" }), baseline, 1000)).toBe("paid");
  });

  it("a renewal of the same plan is detected by the period end moving", () => {
    const renew = { plan: "plus" as const, periodEnd: "2027-01-01" };
    expect(pollDecision(sub({ state: "paid", plan: "plus", plan_period_end: "2027-01-01" }), renew, 5000)).toBe("continue");
    expect(pollDecision(sub({ state: "paid", plan: "plus", plan_period_end: "2027-01-31" }), renew, 5000)).toBe("paid");
  });

  it("times out after 60 seconds", () => {
    expect(pollDecision(null, baseline, POLL_TIMEOUT_MS - 1)).toBe("continue");
    expect(pollDecision(null, baseline, POLL_TIMEOUT_MS)).toBe("timeout");
    // success wins over timeout
    expect(pollDecision(sub({ state: "paid", plan: "pro", plan_period_end: "x" }), baseline, POLL_TIMEOUT_MS + 1)).toBe("paid");
  });
});

describe("admin action forms", () => {
  const now = new Date("2026-12-03T10:00:00Z");
  it("validates days 1..365", () => {
    for (const kind of ["extend_trial", "reduce_trial"] as const) {
      expect(buildAdminAction(kind, { ...form, days: "5" }, now)).toEqual({ ok: true, action: { action: kind, days: 5 } });
      for (const bad of ["", "0", "-1", "1.5", "366", "abc"]) {
        expect(buildAdminAction(kind, { ...form, days: bad }, now).ok).toBe(false);
      }
    }
  });

  it("start_trial defaults days when blank", () => {
    expect(buildAdminAction("start_trial", form, now)).toEqual({ ok: true, action: { action: "start_trial" } });
    expect(buildAdminAction("start_trial", { ...form, days: "14" }, now)).toEqual({ ok: true, action: { action: "start_trial", days: 14 } });
    expect(buildAdminAction("start_trial", { ...form, days: "0" }, now).ok).toBe(false);
  });

  it("set_trial_end requires a future date", () => {
    expect(buildAdminAction("set_trial_end", form, now).ok).toBe(false);
    expect(buildAdminAction("set_trial_end", { ...form, endsAt: "2026-12-01T10:00:00Z" }, now).ok).toBe(false);
    const ok = buildAdminAction("set_trial_end", { ...form, endsAt: "2026-12-10T10:00:00Z" }, now);
    expect(ok).toEqual({ ok: true, action: { action: "set_trial_end", endsAt: "2026-12-10T10:00:00.000Z" } });
  });

  it("set_plan allows 1..366 days and carries the plan", () => {
    expect(buildAdminAction("set_plan", { ...form, plan: "pro", days: "366" }, now)).toEqual({ ok: true, action: { action: "set_plan", plan: "pro", days: 366 } });
    expect(buildAdminAction("set_plan", { ...form, days: "367" }, now).ok).toBe(false);
  });

  it("cancel_plan needs no input", () => {
    expect(buildAdminAction("cancel_plan", form, now)).toEqual({ ok: true, action: { action: "cancel_plan" } });
  });

  it("filters rows by state", () => {
    const rows = [{ state: "paid" as const }, { state: "trial" as const }, { state: "paid" as const }];
    expect(filterRows(rows, "all")).toHaveLength(3);
    expect(filterRows(rows, "paid")).toHaveLength(2);
    expect(filterRows(rows, "expired")).toHaveLength(0);
  });
});

describe("wiring invariants", () => {
  const root = path.resolve(__dirname, "..");
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

  it("loads the Cashfree SDK only in the plans segment layout", () => {
    expect(read("app/vendor/plans/layout.tsx")).toContain("sdk.cashfree.com/js/v3/cashfree.js");
    expect(read("app/vendor/layout.tsx")).not.toContain("cashfree");
  });

  it("marketing pricing section stays deferred and is a server component", () => {
    const css = read("app/home.css");
    expect(css).toMatch(/\.hp-section[^{]*\{[^}]*content-visibility\s*:\s*auto[^}]*contain-intrinsic-size/);
    const tsx = read("components/marketing/VendorHomepage.tsx");
    expect(tsx).not.toMatch(/^"use client"/);
    expect(tsx).toMatch(/<section id="pricing" className="hp-section /);
    expect(tsx).toContain("PLAN_LIST");
  });

  it("admin and vendor navigation include the new sections", () => {
    expect(read("components/dashboard/AdminSidebar.tsx")).toContain('"subscriptions"');
    expect(read("components/dashboard/AdminDashboardShell.tsx")).toContain("<AdminSubscriptions />");
    expect(read("components/vendor/VendorSidebar.tsx")).toContain("/vendor/plans");
    expect(read("components/vendor/VendorTopBar.tsx")).toContain("/vendor/plans");
    expect(read("app/vendor/layout.tsx")).toContain("<PlanBanner />");
  });
});
