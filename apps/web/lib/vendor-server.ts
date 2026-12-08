import type { User } from "@supabase/supabase-js";
import { getSupabase } from "@/lib/supabase";
import { printerReady } from "@/lib/printer-presence";
import { agentUpdateInfo } from "@/lib/agent-release";

export const HEARTBEAT_WINDOW_MS = 90_000;

export interface VendorMeData {
  onboarded: boolean;
  hasShop: boolean;
  user: {
    id: string;
    email: string | null;
    name: string | null;
    avatar_url: string | null;
  };
  profile: {
    user_id: string;
    full_name: string;
    phone: string;
    address: string | null;
    created_at: string;
    updated_at: string;
  } | null;
  shop: {
    id: string;
    name: string;
    location: string | null;
    latitude: number | null;
    longitude: number | null;
    google_place_id: string | null;
    contact_email: string | null;
    contact_phone: string | null;
    status: string;
    virtual_mode: boolean;
  } | null;
  bank: {
    shop_id: string;
    account_holder_name: string | null;
    account_number: string | null;
    ifsc_code: string | null;
    bank_name: string | null;
    branch: string | null;
    upi_id: string | null;
    verified: boolean;
    created_at: string;
    updated_at: string;
  } | null;
}

export async function getVendorMeData(user: User): Promise<VendorMeData> {
  const supabase = getSupabase();

  const [{ data: profile, error: profileError }, { data: shop, error: shopError }] =
    await Promise.all([
      supabase.from("vendor_profiles").select("*").eq("user_id", user.id).maybeSingle(),
      supabase
        .from("shops")
        .select(
          "id, name, location, latitude, longitude, google_place_id, contact_email, contact_phone, status, virtual_mode"
        )
        .eq("owner_id", user.id)
        .maybeSingle(),
    ]);

  if (profileError) throw new Error("Failed to load vendor profile");
  if (shopError) throw new Error("Failed to load vendor shop");

  let bank: VendorMeData["bank"] = null;
  if (shop) {
    const { data: bankData, error: bankError } = await supabase
      .from("vendor_bank_details")
      .select("*")
      .eq("shop_id", shop.id)
      .maybeSingle();
    if (bankError) throw new Error("Failed to load vendor bank details");
    bank = bankData;
  }

  return {
    onboarded: !!profile,
    hasShop: !!shop,
    user: {
      id: user.id,
      email: user.email ?? null,
      name: (user.user_metadata?.full_name as string | undefined) ?? null,
      avatar_url: (user.user_metadata?.avatar_url as string | undefined) ?? null,
    },
    profile,
    shop,
    bank,
  };
}

export async function getVendorShopId(userId: string): Promise<string | null> {
  const supabase = getSupabase();
  const { data: shop, error } = await supabase
    .from("shops")
    .select("id")
    .eq("owner_id", userId)
    .maybeSingle();
  if (error) throw new Error("Failed to resolve vendor shop");
  return shop?.id ?? null;
}

export async function getVendorPrinterData(shopId: string) {
  const supabase = getSupabase();

  const [
    { data: shop, error: shopError },
    { data: printer, error: printerError },
    { data: agents, error: agentError },
  ] = await Promise.all([
    supabase
      .from("shops")
      .select(
        "id, name, virtual_mode, discovered_printers, discovered_at, sound_enabled, sound_language, sound_volume, cash_payments_enabled, default_payment_method, online_payments_enabled"
      )
      .eq("id", shopId)
      .single(),
    supabase
      .from("printers")
      .select(
        "id, os_printer_name, bw_os_printer_name, color_os_printer_name, status, capabilities_source, make_and_model, capabilities_updated_at, mode, connection_type, host, port, wifi_ssid, setup_notes, last_seen_at, online, color_enabled, duplex_enabled"
      )
      .eq("shop_id", shopId)
      .order("id", { ascending: true })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("agents")
      .select("id, status, last_heartbeat, platform, agent_version, agent_variant")
      .eq("shop_id", shopId)
      .order("last_heartbeat", { ascending: false, nullsFirst: false })
      .limit(1),
  ]);

  if (shopError || printerError || agentError || !shop) {
    throw new Error("Could not load printer connection status");
  }

  let agent: NonNullable<typeof agents>[number] | null = agents?.[0] ?? null;
  if (!agent) {
    const { data: newAgent } = await supabase
      .from("agents")
      .insert({
        shop_id: shopId,
        platform: "windows",
        status: "offline",
      })
      .select("id, status, last_heartbeat, platform, agent_version, agent_variant")
      .maybeSingle();
    agent = newAgent;
  }

  const nowMs = Date.now();
  const lastSeenMs = printer?.last_seen_at
    ? new Date(printer.last_seen_at).getTime()
    : agent?.last_heartbeat
    ? new Date(agent.last_heartbeat).getTime()
    : 0;

  const isTestMode = printer?.mode === "test" || shop.virtual_mode === true;
  const agentConnected =
    !!agent?.last_heartbeat &&
    nowMs - Date.parse(agent.last_heartbeat) < HEARTBEAT_WINDOW_MS;
  const discoveryFresh =
    !!shop.discovered_at &&
    nowMs - Date.parse(shop.discovered_at) < HEARTBEAT_WINDOW_MS;
  const hardwareIssue =
    printer?.status === "paper_jam" || printer?.status === "out_of_paper";
  const online =
    isTestMode ||
    (!hardwareIssue &&
      agentConnected &&
      discoveryFresh &&
      printerReady(printer, shop.discovered_printers ?? []) &&
      lastSeenMs > 0);

  return {
    shop: {
      id: shop.id,
      name: shop.name,
      virtual_mode: shop.virtual_mode ?? false,
      cash_payments_enabled: shop.cash_payments_enabled ?? false,
      default_payment_method: (shop.default_payment_method ?? "online") as "online" | "cash",
      online_payments_enabled:
        (shop as { online_payments_enabled?: boolean }).online_payments_enabled ?? true,
    },
    soundSettings: {
      enabled: shop.sound_enabled ?? false,
      language: shop.sound_language ?? "en",
      volume: shop.sound_volume ?? 80,
    },
    printer: printer ?? null,
    agent: agent
      ? {
          id: agent.id,
          status: agent.status,
          platform: agent.platform,
          last_heartbeat: agent.last_heartbeat,
          version: agent.agent_version ?? null,
        }
      : null,
    update: agentUpdateInfo(agent),
    status: {
      mode: (printer?.mode ?? (shop.virtual_mode ? "test" : "real")) as "test" | "real",
      online,
      printer_status: printer?.status ?? (online ? "online" : "offline"),
      agent_connected: agentConnected,
      configured: !!(printer?.bw_os_printer_name || printer?.os_printer_name),
      last_seen_at: printer?.last_seen_at ?? agents?.[0]?.last_heartbeat ?? null,
      heartbeat_window_seconds: HEARTBEAT_WINDOW_MS / 1000,
    },
    discovered_printers:
      (shop.discovered_printers as Array<{
        name: string;
        driver?: string;
        is_default?: boolean;
      }> | null) ?? [],
    discovered_at: shop.discovered_at ?? null,
  };
}
