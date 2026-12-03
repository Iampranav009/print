import { describe, it, expect, afterEach } from "vitest";
import {
  buildReminderLinks,
  buildReminderMessage,
  checkShopAcceptingJobs,
  daysLeft,
  getEntitlement,
  normalizePhone,
  planAdminAction,
  type ShopSubscriptionFields,
} from "../lib/subscription";
import { makeFakeSupabase } from "./fix9c-fakedb";

const NOW = new Date("2026-12-10T12:00:00.000Z");
const at = (days: number, extraMs = 0) => new Date(NOW.getTime() + days * 86_400_000 + extraMs).toISOString();
const shop = (o: Partial<ShopSubscriptionFields> = {}): ShopSubscriptionFields => ({
  plan: "none",
  trial_started_at: null,
  trial_ends_at: null,
  plan_period_start: null,
  plan_period_end: null,
  ...o,
});

describe("getEntitlement states", () => {
  it("not_started: no trial, no plan; jobs allowed", () => {
    const e = getEntitlement(shop(), NOW);
    expect(e.state).toBe("not_started");
    expect(e.trialDaysLeft).toBeNull();
    expect(e.quota).toBeNull();
    expect(e.canAcceptJobs(999999)).toBe(true);
  });

  it("trial: active, unlimited quota, days left rounded up", () => {
    const e = getEntitlement(shop({ trial_started_at: at(-1), trial_ends_at: at(6, 1) }), NOW);
    expect(e.state).toBe("trial");
    expect(e.trialDaysLeft).toBe(7); // 6 days + 1ms rounds up
    expect(e.quota).toBeNull();
    expect(e.canAcceptJobs(1_000_000)).toBe(true);
  });

  it("trial with less than a day left shows 1 day, never 0", () => {
    const e = getEntitlement(shop({ trial_started_at: at(-6), trial_ends_at: at(0, 60_000) }), NOW);
    expect(e.state).toBe("trial");
    expect(e.trialDaysLeft).toBe(1);
  });

  it("trial exactly at its end boundary is expired (end > now is required)", () => {
    const e = getEntitlement(shop({ trial_started_at: at(-7), trial_ends_at: NOW.toISOString() }), NOW);
    expect(e.state).toBe("expired");
    expect(e.trialDaysLeft).toBeNull();
    expect(e.canAcceptJobs(0)).toBe(false);
  });

  it("one millisecond before the end is still a trial", () => {
    const e = getEntitlement(shop({ trial_started_at: at(-7), trial_ends_at: at(0, 1) }), NOW);
    expect(e.state).toBe("trial");
    expect(e.trialDaysLeft).toBe(1);
  });

  it("expired: trial ended in the past", () => {
    expect(getEntitlement(shop({ trial_started_at: at(-10), trial_ends_at: at(-3) }), NOW).state).toBe("expired");
  });

  it("paid wins over an active trial", () => {
    const e = getEntitlement(
      shop({ plan: "pro", trial_started_at: at(-1), trial_ends_at: at(5), plan_period_start: at(-1), plan_period_end: at(29) }),
      NOW
    );
    expect(e.state).toBe("paid");
    expect(e.trialDaysLeft).toBeNull();
    expect(e.daysToRenewal).toBe(29);
  });

  it("paid plan whose period ended falls back to expired, or trial if one is still running", () => {
    const lapsed = shop({ plan: "plus", plan_period_start: at(-31), plan_period_end: at(-1) });
    expect(getEntitlement(lapsed, NOW).state).toBe("expired");
    expect(getEntitlement({ ...lapsed, trial_started_at: at(-2), trial_ends_at: at(2) }, NOW).state).toBe("trial");
  });

  it("period end exactly now is expired", () => {
    expect(getEntitlement(shop({ plan: "pro", plan_period_end: NOW.toISOString() }), NOW).state).toBe("expired");
  });

  it("unknown plan value or garbage dates never grant access", () => {
    expect(getEntitlement(shop({ plan: "gold", trial_started_at: at(-1), trial_ends_at: "nope" }), NOW).state).toBe("expired");
  });

  it("daysLeft is never negative", () => {
    expect(daysLeft(NOW.getTime() - 5 * 86_400_000, NOW.getTime())).toBe(0);
  });
});

describe("Plus quota boundary", () => {
  const plus = getEntitlement(shop({ plan: "plus", plan_period_start: at(-1), plan_period_end: at(29) }), NOW);
  it("quota is 2000 for Plus", () => expect(plus.quota).toBe(2000));
  it("1999 used accepts, 2000 and 2001 do not", () => {
    expect(plus.canAcceptJobs(1999)).toBe(true);
    expect(plus.canAcceptJobs(2000)).toBe(false);
    expect(plus.canAcceptJobs(2001)).toBe(false);
  });
  it("Pro is unlimited", () => {
    const pro = getEntitlement(shop({ plan: "pro", plan_period_start: at(-1), plan_period_end: at(29) }), NOW);
    expect(pro.quota).toBeNull();
    expect(pro.canAcceptJobs(10_000_000)).toBe(true);
  });
  it("counts usage from the period start while paid", () => {
    expect(plus.usageSince).toBe(at(-1));
  });
});

describe("planAdminAction", () => {
  const trial = shop({ trial_started_at: at(-1), trial_ends_at: at(3) });

  it("extend_trial adds days to the current end, or to now when expired", () => {
    const r = planAdminAction(trial, { action: "extend_trial", days: 4 }, NOW);
    expect(r).toMatchObject({ ok: true, kind: "trial_changed", patch: { trial_ends_at: at(7) } });
    const r2 = planAdminAction(shop({ trial_started_at: at(-20), trial_ends_at: at(-10) }), { action: "extend_trial", days: 2 }, NOW);
    expect(r2).toMatchObject({ ok: true, patch: { trial_ends_at: at(2) } });
  });

  it("extend_trial on a not-started shop also sets trial_started_at", () => {
    const r = planAdminAction(shop(), { action: "extend_trial", days: 3 }, NOW);
    expect(r).toMatchObject({ ok: true, patch: { trial_started_at: NOW.toISOString(), trial_ends_at: at(3) } });
  });

  it("reduce_trial subtracts days but never goes below now", () => {
    expect(planAdminAction(trial, { action: "reduce_trial", days: 1 }, NOW)).toMatchObject({ ok: true, patch: { trial_ends_at: at(2) } });
    expect(planAdminAction(trial, { action: "reduce_trial", days: 365 }, NOW)).toMatchObject({ ok: true, patch: { trial_ends_at: NOW.toISOString() } });
  });

  it("reduce_trial needs an active trial", () => {
    expect(planAdminAction(shop(), { action: "reduce_trial", days: 1 }, NOW).ok).toBe(false);
    expect(planAdminAction(shop({ trial_started_at: at(-9), trial_ends_at: at(-2) }), { action: "reduce_trial", days: 1 }, NOW).ok).toBe(false);
  });

  it("set_trial_end must be a valid future date", () => {
    expect(planAdminAction(trial, { action: "set_trial_end", endsAt: at(10) }, NOW)).toMatchObject({ ok: true, patch: { trial_ends_at: at(10) } });
    expect(planAdminAction(trial, { action: "set_trial_end", endsAt: at(-1) }, NOW).ok).toBe(false);
    expect(planAdminAction(trial, { action: "set_trial_end", endsAt: NOW.toISOString() }, NOW).ok).toBe(false);
    expect(planAdminAction(trial, { action: "set_trial_end", endsAt: "tomorrow" }, NOW).ok).toBe(false);
    expect(planAdminAction(trial, { action: "set_trial_end" }, NOW).ok).toBe(false);
  });

  it("start_trial defaults to 7 days and restarts from now", () => {
    expect(planAdminAction(trial, { action: "start_trial" }, NOW)).toMatchObject({
      ok: true,
      kind: "trial_started",
      patch: { trial_started_at: NOW.toISOString(), trial_ends_at: at(7) },
    });
    expect(planAdminAction(trial, { action: "start_trial", days: 14 }, NOW)).toMatchObject({ patch: { trial_ends_at: at(14) } });
  });

  it("set_plan validates plan and days 1..366 and starts now", () => {
    expect(planAdminAction(shop(), { action: "set_plan", plan: "plus", days: 30 }, NOW)).toMatchObject({
      ok: true,
      kind: "plan_set",
      patch: { plan: "plus", plan_period_start: NOW.toISOString(), plan_period_end: at(30) },
    });
    expect(planAdminAction(shop(), { action: "set_plan", plan: "plus", days: 366 }, NOW).ok).toBe(true);
    expect(planAdminAction(shop(), { action: "set_plan", plan: "plus", days: 367 }, NOW).ok).toBe(false);
    expect(planAdminAction(shop(), { action: "set_plan", plan: "plus", days: 0 }, NOW).ok).toBe(false);
    expect(planAdminAction(shop(), { action: "set_plan", plan: "gold", days: 5 }, NOW).ok).toBe(false);
  });

  it("cancel_plan ends the period now and needs a plan", () => {
    const paid = shop({ plan: "pro", plan_period_start: at(-5), plan_period_end: at(25) });
    expect(planAdminAction(paid, { action: "cancel_plan" }, NOW)).toMatchObject({ ok: true, patch: { plan_period_end: NOW.toISOString() } });
    expect(planAdminAction(shop(), { action: "cancel_plan" }, NOW).ok).toBe(false);
  });

  it("rejects bad days (0, 366, fractions, strings) and unknown actions", () => {
    for (const days of [0, 366, 1.5, "3", null, -1, NaN]) {
      expect(planAdminAction(trial, { action: "extend_trial", days }, NOW).ok).toBe(false);
    }
    expect(planAdminAction(trial, { action: "extend_trial", days: 365 }, NOW).ok).toBe(true);
    expect(planAdminAction(trial, { action: "explode" }, NOW).ok).toBe(false);
    expect(planAdminAction(trial, null, NOW).ok).toBe(false);
  });
});

describe("reminder message and links", () => {
  const base = { shopName: "Copy Corner", url: "https://x.test/vendor/plans" };
  const sub = (o: object) => ({ state: "trial" as const, plan: "none" as const, trial_days_left: 3, days_to_renewal: null, usage: { used: 0, quota: null }, ...o });

  it("trial message names the shop, days and URL", () => {
    const m = buildReminderMessage({ ...base, sub: sub({}) });
    expect(m).toContain("Copy Corner");
    expect(m).toContain("3 days");
    expect(m).toContain("https://x.test/vendor/plans");
  });
  it("singular day", () => expect(buildReminderMessage({ ...base, sub: sub({ trial_days_left: 1 }) })).toContain("1 day."));
  it("expired, not started, renewal, and quota variants", () => {
    expect(buildReminderMessage({ ...base, sub: sub({ state: "expired", trial_days_left: null }) })).toContain("has ended");
    expect(buildReminderMessage({ ...base, sub: sub({ state: "not_started", trial_days_left: null }) })).toContain("7-day free trial");
    const paid = { state: "paid" as const, plan: "plus" as const, trial_days_left: null, days_to_renewal: 5 };
    expect(buildReminderMessage({ ...base, sub: sub({ ...paid, usage: { used: 100, quota: 2000 } }) })).toContain("renews in 5 days");
    expect(buildReminderMessage({ ...base, sub: sub({ ...paid, usage: { used: 1600, quota: 2000 } }) })).toContain("1,600 of 2,000");
    expect(buildReminderMessage({ ...base, sub: sub({ ...paid, usage: { used: 1599, quota: 2000 } }) })).toContain("renews in");
  });

  it("normalizes phone numbers", () => {
    expect(normalizePhone("98765 43210")).toBe("919876543210");
    expect(normalizePhone("+91 98765-43210")).toBe("919876543210");
    expect(normalizePhone("09876543210")).toBe("919876543210");
    expect(normalizePhone("12345")).toBeNull();
    expect(normalizePhone(null)).toBeNull();
  });

  it("builds wa.me, mailto and sms links with encoded text", () => {
    const l = buildReminderLinks("9876543210", "a@b.in", "Hi & bye?");
    expect(l.whatsapp).toBe("https://wa.me/919876543210?text=Hi%20%26%20bye%3F");
    expect(l.email).toBe("mailto:a@b.in?subject=Your%20HIMMER%20plan&body=Hi%20%26%20bye%3F");
    expect(l.sms).toBe("sms:+919876543210?body=Hi%20%26%20bye%3F");
  });
  it("returns null links for missing or malformed contacts", () => {
    expect(buildReminderLinks(null, "not-an-email", "x")).toEqual({ whatsapp: null, email: null, sms: null });
  });
});

describe("checkShopAcceptingJobs (enforcement flag)", () => {
  const original = process.env.SUBSCRIPTION_ENFORCEMENT;
  afterEach(() => {
    if (original === undefined) delete process.env.SUBSCRIPTION_ENFORCEMENT;
    else process.env.SUBSCRIPTION_ENFORCEMENT = original;
  });
  const dbFor = (shopRow: Record<string, unknown>, jobs = 0) => {
    const rows = Array.from({ length: jobs }, () => ({
      shop_id: "s1",
      status: "printed",
      created_at: new Date(Date.now() - 1000).toISOString(),
    }));
    return makeFakeSupabase({ shops: [{ id: "s1", ...shopRow }], print_jobs: rows }) as never;
  };
  const past = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();

  it("flag off: always accepting, even for an expired shop (no query made)", async () => {
    delete process.env.SUBSCRIPTION_ENFORCEMENT;
    const expired = dbFor({ plan: "none", trial_started_at: past(-9), trial_ends_at: past(-2) });
    expect(await checkShopAcceptingJobs(expired, "s1")).toEqual({ accepting: true });
    process.env.SUBSCRIPTION_ENFORCEMENT = "off";
    expect(await checkShopAcceptingJobs(expired, "s1")).toEqual({ accepting: true });
  });

  it("flag on: expired shop is refused with SHOP_SUBSCRIPTION_INACTIVE", async () => {
    process.env.SUBSCRIPTION_ENFORCEMENT = "on";
    const r = await checkShopAcceptingJobs(dbFor({ plan: "none", trial_started_at: past(-9), trial_ends_at: past(-2) }), "s1");
    expect(r).toMatchObject({ accepting: false, code: "SHOP_SUBSCRIPTION_INACTIVE" });
    expect(r.reason).toBeTruthy();
  });

  it("flag on: not-started, trial and Pro shops accept", async () => {
    process.env.SUBSCRIPTION_ENFORCEMENT = "on";
    expect((await checkShopAcceptingJobs(dbFor({ plan: "none", trial_started_at: null }), "s1")).accepting).toBe(true);
    expect((await checkShopAcceptingJobs(dbFor({ plan: "none", trial_started_at: past(-1), trial_ends_at: past(5) }), "s1")).accepting).toBe(true);
    expect((await checkShopAcceptingJobs(dbFor({ plan: "pro", plan_period_start: past(-1), plan_period_end: past(20) }, 5), "s1")).accepting).toBe(true);
  });

  it("flag on: Plus at the quota is refused with SHOP_QUOTA_REACHED, one below is fine", async () => {
    process.env.SUBSCRIPTION_ENFORCEMENT = "on";
    const plus = { plan: "plus", plan_period_start: past(-1), plan_period_end: past(20) };
    expect((await checkShopAcceptingJobs(dbFor(plus, 1999), "s1")).accepting).toBe(true);
    expect(await checkShopAcceptingJobs(dbFor(plus, 2000), "s1")).toMatchObject({ accepting: false, code: "SHOP_QUOTA_REACHED" });
  });

  it("flag on: unreadable subscription fails open", async () => {
    process.env.SUBSCRIPTION_ENFORCEMENT = "on";
    expect(await checkShopAcceptingJobs(makeFakeSupabase({ shops: [] }) as never, "missing")).toEqual({ accepting: true });
  });
});
