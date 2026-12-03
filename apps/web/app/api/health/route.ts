import { requireAdmin } from "@/lib/admin";

const PILOT_SHOP_ID = "00000000-0000-0000-0000-000000000001";

export async function GET() {
  const gate = await requireAdmin();
  const isAdminCaller = !gate.error;

  const checks: Record<string, { ok: boolean; detail?: string }> = {};

  // 1. Supabase connection
  try {
    const { getSupabase } = await import("@/lib/supabase");
    const supabase = getSupabase();

    const { error } = await supabase.from("shops").select("id").limit(1);

    checks.supabase = error ? { ok: false, detail: "Query failed" } : { ok: true };
  } catch {
    checks.supabase = { ok: false, detail: "Failed to connect" };
  }

  // 2. Documents bucket
  try {
    const { getSupabase } = await import("@/lib/supabase");
    const supabase = getSupabase();

    const { data, error } = await supabase.storage.getBucket("documents");

    if (error || !data) {
      checks.storage = { ok: false, detail: "Bucket not found" };
    } else {
      checks.storage = { ok: true, detail: `public=${data.public}` };
    }
  } catch {
    checks.storage = { ok: false, detail: "Storage check failed" };
  }

  // 3. Pilot shop present
  try {
    const { getSupabase } = await import("@/lib/supabase");
    const supabase = getSupabase();

    const { data, error } = await supabase
      .from("shops")
      .select("id, name")
      .eq("id", PILOT_SHOP_ID)
      .single();

    if (error || !data) {
      checks.pilotShop = {
        ok: false,
        detail: "Pilot shop not found",
      };
    } else {
      checks.pilotShop = { ok: true, detail: data.name };
    }
  } catch {
    checks.pilotShop = { ok: false, detail: "Check failed" };
  }

  // 4. Cashfree keys loaded (presence check only)
  const missing = ["CASHFREE_APP_ID", "CASHFREE_SECRET_KEY", "CASHFREE_ENV"].filter(
    (k) => !process.env[k]
  );
  checks.cashfree = missing.length
    ? { ok: false, detail: `Missing ${missing.length} configuration value(s)` }
    : { ok: true, detail: process.env.CASHFREE_ENV };

  const allOk = Object.values(checks).every((c) => c.ok);
  const status = allOk ? "healthy" : "unhealthy";

  if (!isAdminCaller) {
    return Response.json(
      { status },
      { status: allOk ? 200 : 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  return Response.json(
    { status, checks },
    { status: allOk ? 200 : 503, headers: { "Cache-Control": "no-store" } }
  );
}
