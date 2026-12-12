// GET  /api/vendor/printer — printer connection + mode + live status for
//                            the signed-in vendor's shop.
// PUT  /api/vendor/printer — update mode + connection config in one call.
//
// Online detection: printer is "online" if last_seen_at is within
// HEARTBEAT_WINDOW_MS (agent heartbeats every 30s in production). In test
// mode online is always true — the virtual printer never dies.

import { NextRequest } from "next/server";
import { createClient as createServerSupabase } from "@/lib/supabase/server";
import { getSupabase } from "@/lib/supabase";
import { isAdmin } from "@/lib/admin";
import { getVendorPrinterData, getVendorShopId } from "@/lib/vendor-server";

async function requireVendorShop() {
  const authed = await createServerSupabase();
  const { data: { user } } = await authed.auth.getUser();
  if (!user) return { user: null, shopId: null as string | null };

  const shopId = await getVendorShopId(user.id);
  return { user, shopId };
}

interface PrinterConfigBody {
  mode?: "test" | "real";
  connection_type?: "wifi" | "usb" | "network" | null;
  host?: string | null;
  port?: number | null;
  wifi_ssid?: string | null;
  os_printer_name?: string | null;
  bw_os_printer_name?: string | null;
  color_os_printer_name?: string | null;
  setup_notes?: string | null;
  // Partner-controlled feature toggles (migration 0018).
  color_enabled?: boolean;
  duplex_enabled?: boolean;
  // Sound-box settings (migration 0019).
  sound_enabled?: boolean;
  sound_language?: string;
  sound_volume?: number;
  cash_payments_enabled?: boolean;
  default_payment_method?: "online" | "cash";
  online_payments_enabled?: boolean;
}

const TEXT_LIMITS = {
  os_printer_name: 255, bw_os_printer_name: 255, color_os_printer_name: 255,
  host: 255, wifi_ssid: 64, setup_notes: 1000, sound_language: 10,
} as const;

/** Type and length checks for every field, so a wrong JSON type is a 400, not a 500. */
function validatePrinterBody(body: Record<string, unknown>): string | null {
  for (const [key, max] of Object.entries(TEXT_LIMITS)) {
    const v = body[key];
    if (v !== undefined && v !== null && (typeof v !== "string" || v.length > max)) return `Invalid ${key}`;
  }
  for (const key of ["color_enabled", "duplex_enabled", "sound_enabled", "online_payments_enabled", "cash_payments_enabled"]) {
    if (body[key] !== undefined && typeof body[key] !== "boolean") return `${key} must be true or false`;
  }
  const ct = body.connection_type;
  if (ct !== undefined && ct !== null && !["wifi", "usb", "network"].includes(ct as string)) return "Invalid connection_type";
  const vol = body.sound_volume;
  if (vol !== undefined && (typeof vol !== "number" || !Number.isFinite(vol))) return "Invalid sound_volume";
  return null;
}

export async function GET() {
  const { user, shopId } = await requireVendorShop();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!shopId) return Response.json({ error: "No shop assigned" }, { status: 404 });

  try {
    const data = await getVendorPrinterData(shopId);
    return Response.json({ ...data, can_toggle_mode: isAdmin(user) });
  } catch (err) {
    console.error("[vendor/printer] GET failed:", err);
    return Response.json({ error: "Could not load printer connection status" }, { status: 503 });
  }
}

export async function PUT(req: NextRequest) {
  const { user, shopId } = await requireVendorShop();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!shopId) return Response.json({ error: "No shop assigned" }, { status: 404 });

  let body: PrinterConfigBody & { virtual_mode?: unknown };
  try {
    body = (await req.json()) as PrinterConfigBody & { virtual_mode?: unknown };
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return Response.json({ error: "Invalid request body" }, { status: 400 });
  }

  const fieldError = validatePrinterBody(body as unknown as Record<string, unknown>);
  if (fieldError) return Response.json({ error: fieldError }, { status: 400 });

  const adminUser = isAdmin(user);
  if (body.mode !== undefined || body.virtual_mode !== undefined) {
    if (!adminUser) {
      return Response.json(
        { error: "Only admins can switch printer test mode." },
        { status: 403 }
      );
    }
    if (body.mode !== undefined && body.mode !== "test" && body.mode !== "real") {
      return Response.json({ error: "Invalid printer mode" }, { status: 400 });
    }
  }

  const supabase = getSupabase();
  const routingChanged = body.bw_os_printer_name !== undefined || body.color_os_printer_name !== undefined;
  if (routingChanged) {
    if (typeof body.bw_os_printer_name !== "string" || !body.bw_os_printer_name.trim() ||
        typeof body.color_os_printer_name !== "string" || !body.color_os_printer_name.trim()) {
      return Response.json({ error: "Choose a printer for both black-and-white and color. You can use the same printer." }, { status: 400 });
    }
    body.os_printer_name = body.bw_os_printer_name;
  }
  // Checked after routing normalisation so a routing-only update that sets connection_type is valid.
  if (body.connection_type && !body.os_printer_name?.trim()) {
    return Response.json({ error: "Select an installed printer on the shop computer." }, { status: 400 });
  }
  const namesToCheck = [body.bw_os_printer_name, body.color_os_printer_name, body.os_printer_name]
    .filter((n): n is string => typeof n === "string" && n.trim() !== "");
  if (namesToCheck.length > 0) {
    const { data: discovery } = await supabase.from("shops").select("discovered_printers").eq("id", shopId).single();
    const names = new Set((discovery?.discovered_printers ?? []).map((p: { name: string }) => p.name));
    // shortcut: when the agent has reported no printers yet, manual entry is allowed (the modal offers it); tighten once discovery is mandatory.
    if (names.size > 0 && !namesToCheck.every((n) => names.has(n.trim()) || names.has(n))) {
      return Response.json({ error: "Select a printer detected by the HIMMER app. Wait for discovery to refresh." }, { status: 400 });
    }
  }
  if (body.port !== undefined && body.port !== null && (!Number.isInteger(body.port) || body.port < 1 || body.port > 65535)) {
    return Response.json({ error: "Port must be a whole number between 1 and 65535." }, { status: 400 });
  }
  if (body.sound_enabled !== undefined && typeof body.sound_enabled !== "boolean") {
    return Response.json({ error: "sound_enabled must be true or false." }, { status: 400 });
  }
  if (body.sound_language !== undefined && (typeof body.sound_language !== "string" || body.sound_language.length > 10)) {
    return Response.json({ error: "Invalid sound language." }, { status: 400 });
  }

  // 1. Update shop-level fields (virtual_mode + optional sound settings).
  // Do this FIRST so a mode toggle succeeds even if the printer table is
  // missing migration 0016's new columns.
  const shopPatch: Record<string, unknown> = {};
  if (adminUser) {
    if (body.mode !== undefined) shopPatch.virtual_mode = body.mode === "test";
    else if (typeof body.virtual_mode === "boolean") shopPatch.virtual_mode = body.virtual_mode;
  }
  if (body.sound_enabled !== undefined) shopPatch.sound_enabled = body.sound_enabled;
  if (body.sound_language !== undefined) shopPatch.sound_language = body.sound_language;
  if (body.sound_volume !== undefined) {
    const vol = Math.round(body.sound_volume);
    if (vol >= 0 && vol <= 100) shopPatch.sound_volume = vol;
  }
  if (body.online_payments_enabled !== undefined || body.cash_payments_enabled !== undefined) {
    for (const key of ["online_payments_enabled", "cash_payments_enabled"] as const) {
      if (body[key] !== undefined && typeof body[key] !== "boolean") {
        return Response.json({ error: "Payment toggles must be true or false." }, { status: 400 });
      }
    }
    const { data: current } = await supabase
      .from("shops")
      .select("online_payments_enabled, cash_payments_enabled, default_payment_method")
      .eq("id", shopId)
      .maybeSingle();
    const online = body.online_payments_enabled ?? current?.online_payments_enabled ?? true;
    const cash = body.cash_payments_enabled ?? current?.cash_payments_enabled ?? false;
    if (!online && !cash) {
      // Customers could not pay at all.
      return Response.json({ error: "Keep at least one payment method enabled." }, { status: 400 });
    }
    shopPatch.online_payments_enabled = online;
    shopPatch.cash_payments_enabled = cash;
    // Never leave a disabled method as the default.
    const wanted = body.default_payment_method ?? current?.default_payment_method ?? "online";
    if (wanted === "cash" && !cash) shopPatch.default_payment_method = "online";
    else if (wanted === "online" && !online) shopPatch.default_payment_method = "cash";
  }
  if (body.default_payment_method !== undefined) {
    if (!['online', 'cash'].includes(body.default_payment_method)) {
      return Response.json({ error: "Invalid default payment method" }, { status: 400 });
    }
    if (body.default_payment_method === "cash") {
      let cashOn = body.cash_payments_enabled;
      if (cashOn === undefined) {
        const { data: cur } = await supabase.from("shops").select("cash_payments_enabled").eq("id", shopId).maybeSingle();
        cashOn = !!cur?.cash_payments_enabled;
      }
      if (!cashOn) {
        return Response.json({ error: "Enable cash payments before making cash the default." }, { status: 400 });
      }
    }
    shopPatch.default_payment_method = body.default_payment_method;
  }

  if (Object.keys(shopPatch).length > 0) {
    const { error: shopErr } = await supabase
      .from("shops")
      .update(shopPatch)
      .eq("id", shopId);
    if (shopErr) {
      console.error("[vendor/printer] shops update failed", shopErr);
      return Response.json(
        { error: "Could not update shop settings" },
        { status: 500 }
      );
    }
  }

  // Early return if only sound settings were updated (no printer row changes needed).
  if (body.mode === undefined && Object.keys(body).every(
    (k) => ["sound_enabled", "sound_language", "sound_volume", "cash_payments_enabled", "default_payment_method", "online_payments_enabled"].includes(k)
  )) {
    return Response.json({ ok: true });
  }

  // 2. Try to sync printer-level fields. If migration 0016 hasn't been
  // applied yet the mode/connection columns won't exist — that's a
  // best-effort update; we still return success because the primary
  // source of truth (shops.virtual_mode) was updated above.
  const { data: existing } = await supabase
    .from("printers")
    .select("id")
    .eq("shop_id", shopId)
    .order("id")
    .limit(1)
    .maybeSingle();

  const patch: Record<string, unknown> = {};
  if (routingChanged) {
    patch.bw_os_printer_name = body.bw_os_printer_name;
    patch.color_os_printer_name = body.color_os_printer_name;
  } else if (body.os_printer_name !== undefined) {
    // The legacy single-printer editor explicitly assigns the same printer to both.
    patch.bw_os_printer_name = body.os_printer_name;
    patch.color_os_printer_name = body.os_printer_name;
  }
  if (body.mode !== undefined) patch.mode = body.mode;
  if (body.connection_type !== undefined) patch.connection_type = body.connection_type;
  if (body.host !== undefined) patch.host = body.host?.trim() || null;
  if (body.port !== undefined) patch.port = body.port;
  if (body.wifi_ssid !== undefined) patch.wifi_ssid = body.wifi_ssid?.trim() || null;
  const trimmedOsPrinterName = body.os_printer_name?.trim();
  if (trimmedOsPrinterName) {
    patch.os_printer_name = trimmedOsPrinterName;
  }
  if (body.setup_notes !== undefined) patch.setup_notes = body.setup_notes;
  if (body.color_enabled !== undefined) patch.color_enabled = body.color_enabled;
  if (body.duplex_enabled !== undefined) patch.duplex_enabled = body.duplex_enabled;

  if (body.os_printer_name !== undefined) {
    patch.online = false;
    patch.last_seen_at = null;
  }

  let printerId: string | undefined;
  let schemaWarning: string | undefined;

  const tryUpdate = async (
    columns: Record<string, unknown>
  ): Promise<{ data: { id: string } | null; error: { message: string } | null }> => {
    if (!existing) return { data: null, error: null };
    if (Object.keys(columns).length === 0) {
      return { data: { id: existing.id }, error: null };
    }
    return await supabase
      .from("printers")
      .update(columns)
      .eq("id", existing.id)
      .select("id")
      .maybeSingle();
  };

  const tryInsert = async (
    columns: Record<string, unknown>
  ): Promise<{ data: { id: string } | null; error: { message: string } | null }> => {
    return await supabase.from("printers").insert(columns).select("id").maybeSingle();
  };

  const isMissingColumnErr = (msg?: string | null) =>
    !!msg && /column .* does not exist|Could not find the .* column/i.test(msg);

  if (existing) {
    let result = await tryUpdate(patch);
    if (result.error && isMissingColumnErr(result.error.message) && !routingChanged && body.os_printer_name === undefined) {
      // Retry with only the columns that shipped in the original schema —
      // i.e. drop the mode/connection_type/host/... fields.
      const legacyPatch: Record<string, unknown> = {};
      if (patch.os_printer_name !== undefined) {
        legacyPatch.os_printer_name = patch.os_printer_name;
      }
      if (Object.keys(legacyPatch).length > 0) {
        result = await tryUpdate(legacyPatch);
      } else {
        result = { data: { id: existing.id }, error: null };
      }
      schemaWarning =
        "Migration 0016 is not applied — printer connection fields skipped. Run supabase/migrations/0016_printer_connection.sql in Supabase to enable Wi-Fi/USB/Network config.";
    }
    if (result.error) {
      console.error("[vendor/printer] update failed", result.error);
      return Response.json(
        { error: "Could not update printer settings" },
        { status: 500 }
      );
    }
    printerId = result.data?.id;
  } else {
    const insertRow: Record<string, unknown> = {
      shop_id: shopId,
      os_printer_name: body.os_printer_name?.trim() || "default",
      mode: adminUser && body.mode ? body.mode : "real",
      connection_type: body.connection_type ?? null,
      host: body.host?.trim() || null,
      port: body.port ?? null,
      wifi_ssid: body.wifi_ssid?.trim() || null,
      setup_notes: body.setup_notes ?? null,
      bw_os_printer_name: body.bw_os_printer_name ?? body.os_printer_name ?? null,
      color_os_printer_name: body.color_os_printer_name ?? body.os_printer_name ?? null,
    };
    if (body.color_enabled !== undefined) insertRow.color_enabled = body.color_enabled;
    if (body.duplex_enabled !== undefined) insertRow.duplex_enabled = body.duplex_enabled;
    let result = await tryInsert(insertRow);
    if (result.error && isMissingColumnErr(result.error.message) && !routingChanged && body.os_printer_name === undefined) {
      result = await tryInsert({
        shop_id: shopId,
        os_printer_name: insertRow.os_printer_name,
      });
      schemaWarning =
        "Migration 0016 is not applied — printer row created without connection fields.";
    }
    if (result.error) {
      console.error("[vendor/printer] insert failed", result.error);
      return Response.json(
        { error: "Could not create printer configuration" },
        { status: 500 }
      );
    }
    printerId = result.data?.id;
  }

  return Response.json({
    ok: true,
    printer_id: printerId,
    mode: body.mode,
    ...(schemaWarning ? { warning: schemaWarning } : {}),
  });
}
