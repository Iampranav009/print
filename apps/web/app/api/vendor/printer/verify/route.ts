// Verify the shop-local OS printer through its outbound agent heartbeat.

import { createClient as createServerSupabase } from "@/lib/supabase/server";
import { getSupabase } from "@/lib/supabase";
import { getVendorPrinterData } from "@/lib/vendor-server";

export async function POST() {
  const authed = await createServerSupabase();
  const { data: { user } } = await authed.auth.getUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const supabase = getSupabase();

  const { data: shop } = await supabase
    .from("shops")
    .select("id, virtual_mode")
    .eq("owner_id", user.id)
    .maybeSingle();
  if (!shop) return Response.json({ error: "No shop assigned" }, { status: 404 });

  const { data: printer } = await supabase
    .from("printers")
    .select("id, mode, connection_type, os_printer_name, online, last_seen_at")
    .eq("shop_id", shop.id)
    .order("id", { ascending: true })
    .limit(1)
    .maybeSingle();

  const mode = printer?.mode ?? (shop.virtual_mode ? "test" : "real");

  // ── Test mode: always green ────────────────────────────────────────────
  if (mode === "test") {
    if (printer) {
      await supabase
        .from("printers")
        .update({ online: true, last_seen_at: new Date().toISOString() })
        .eq("id", printer.id);
    }
    return Response.json({
      ok: true,
      mode: "test",
      message: "Virtual printer — always ready.",
    });
  }

  if (!printer) {
    return Response.json(
      { ok: false, error: "No printer configured yet. Select and save the installed printer first." },
      { status: 400 }
    );
  }

  // Same readiness rules as GET /api/vendor/printer (heartbeat, discovery, colour routing, paper faults).
  let data;
  try {
    data = await getVendorPrinterData(shop.id);
  } catch {
    return Response.json({ ok: false, error: "Could not check the printer right now." }, { status: 503 });
  }
  const online = data.status.online;
  const fault = data.printer?.status === "paper_jam" || data.printer?.status === "out_of_paper";
  return Response.json({
    ok: online,
    mode: "real",
    connection_type: printer.connection_type,
    message: online
      ? "The agent is connected and the selected printer is installed on the shop computer."
      : fault
        ? "The printer reports a paper jam or is out of paper. Fix it, then verify again."
        : "Waiting for the agent to confirm the selected printer. Check that the agent is running and the printer is installed; allow up to 30 seconds after saving.",
    last_heartbeat_at: data.agent?.last_heartbeat ?? null,
  });
}
