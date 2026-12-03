// POST /api/vendor/subscription/start-trial — one-time free trial, no payment.
import { getSupabase } from "@/lib/supabase";
import { TRIAL_DAYS } from "@/lib/plans";
import { buildSummary, countUsage, getEntitlement } from "@/lib/subscription";
import { getOwnerShop, logSubscriptionEvent } from "@/lib/subscription-server";

export async function POST() {
  const gate = await getOwnerShop();
  if (!gate.ok) return gate.response;
  const { shop, user } = gate;

  const now = new Date();
  if (getEntitlement(shop, now).state !== "not_started") {
    return Response.json({ error: "A trial or plan was already started for this shop" }, { status: 409 });
  }

  const supabase = getSupabase();
  const patch = {
    trial_started_at: now.toISOString(),
    trial_ends_at: new Date(now.getTime() + TRIAL_DAYS * 86_400_000).toISOString(),
  };
  // trial_started_at is null in the filter, so two simultaneous taps start only one trial.
  const { data: updated, error } = await supabase
    .from("shops")
    .update(patch)
    .eq("id", shop.id)
    .is("trial_started_at", null)
    .eq("plan", "none")
    .select("plan, trial_started_at, trial_ends_at, plan_period_start, plan_period_end")
    .maybeSingle();
  if (error) {
    console.error("[vendor/subscription] start-trial failed:", error);
    return Response.json({ error: "Could not start the trial" }, { status: 500 });
  }
  if (!updated) return Response.json({ error: "A trial or plan was already started for this shop" }, { status: 409 });

  await logSubscriptionEvent(supabase, shop.id, "trial_started", user.id, { days: TRIAL_DAYS, by: "vendor" });
  const fields = updated as typeof shop;
  const used = await countUsage(supabase, shop.id, getEntitlement(fields, now).usageSince).catch(() => 0);
  return Response.json({ subscription: buildSummary(shop.id, fields, used, now) });
}
