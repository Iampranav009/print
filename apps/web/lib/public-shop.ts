import { cache } from "react";
import { getSupabase } from "@/lib/supabase";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEARTBEAT_WINDOW_MS = 90_000;

export function getSiteUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || "https://www.himmer.in").replace(/\/+$/, "");
}

export function isValidShopId(shopId: string): boolean {
  return UUID_RE.test(shopId);
}

export function formatPaiseToInr(paise: number): string {
  if (!Number.isFinite(paise) || paise <= 0) return "₹0";
  const rupees = paise / 100;
  return Number.isInteger(rupees) ? `₹${rupees}` : `₹${rupees.toFixed(2)}`;
}

export interface PublicShopData {
  id: string;
  name: string;
  location: string | null;
  latitude: number | null;
  longitude: number | null;
  virtualMode: boolean;
  cashPaymentsEnabled: boolean;
  onlinePaymentsEnabled: boolean;
  pricing: {
    bwPagePaise: number;
    colorPagePaise: number;
    a3Multiplier: number;
    duplexFactor: number;
    minChargePaise: number;
  } | null;
  printer: {
    online: boolean;
    mode: "test" | "real";
    colorEnabled: boolean;
    duplexEnabled: boolean;
  };
}

export function buildDirectionsUrl(shop: Pick<PublicShopData, "name" | "location" | "latitude" | "longitude">): string | null {
  if (shop.latitude != null && shop.longitude != null && Number.isFinite(shop.latitude) && Number.isFinite(shop.longitude)) {
    return `https://www.google.com/maps/search/?api=1&query=${shop.latitude},${shop.longitude}`;
  }
  const q = [shop.name, shop.location].filter(Boolean).join(", ").trim();
  if (!q) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}

export const getPublicShop = cache(async (shopId: string): Promise<PublicShopData | null> => {
  if (!isValidShopId(shopId)) return null;
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return null;
  }

  try {
    const supabase = getSupabase();

    const { data: shop, error: shopErr } = await supabase
      .from("shops")
      .select(
        "id, name, location, latitude, longitude, status, virtual_mode, cash_payments_enabled, online_payments_enabled"
      )
      .eq("id", shopId)
      .single();

    if (shopErr || !shop || shop.status !== "active") {
      return null;
    }

    const [{ data: pricing }, { data: printers }] = await Promise.all([
      supabase
        .from("pricing")
        .select("bw_page_paise, color_page_paise, a3_multiplier, duplex_factor, min_charge_paise")
        .eq("shop_id", shopId)
        .maybeSingle(),
      supabase
        .from("printers")
        .select("mode, last_seen_at, color_enabled, duplex_enabled")
        .eq("shop_id", shopId)
        .order("id", { ascending: true })
        .limit(1),
    ]);

    const primary = printers?.[0];
    const primaryMode: "test" | "real" =
      primary?.mode === "test" || primary?.mode === "real"
        ? primary.mode
        : shop.virtual_mode
          ? "test"
          : "real";
    const lastSeenMs = primary?.last_seen_at ? new Date(primary.last_seen_at).getTime() : 0;
    const printerOnline =
      primaryMode === "test" || (lastSeenMs > 0 && Date.now() - lastSeenMs < HEARTBEAT_WINDOW_MS);

    const lat = shop.latitude != null ? Number(shop.latitude) : null;
    const lng = shop.longitude != null ? Number(shop.longitude) : null;

    return {
      id: shop.id,
      name: shop.name,
      location: shop.location ?? null,
      latitude: lat !== null && Number.isFinite(lat) ? lat : null,
      longitude: lng !== null && Number.isFinite(lng) ? lng : null,
      virtualMode: Boolean(shop.virtual_mode),
      cashPaymentsEnabled: Boolean(shop.cash_payments_enabled),
      onlinePaymentsEnabled: (shop as { online_payments_enabled?: boolean }).online_payments_enabled ?? true,
      pricing: pricing
        ? {
            bwPagePaise: Number(pricing.bw_page_paise),
            colorPagePaise: Number(pricing.color_page_paise),
            a3Multiplier: Number(pricing.a3_multiplier),
            duplexFactor: Number(pricing.duplex_factor),
            minChargePaise: Number(pricing.min_charge_paise),
          }
        : null,
      printer: {
        online: printerOnline,
        mode: primaryMode,
        colorEnabled: (primary as { color_enabled?: boolean } | undefined)?.color_enabled ?? true,
        duplexEnabled: (primary as { duplex_enabled?: boolean } | undefined)?.duplex_enabled ?? true,
      },
    };
  } catch {
    return null;
  }
});

export async function getActivePublicShopEntries(
  limit = 5000
): Promise<Array<{ id: string; lastModified: string | null }>> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return [];
  }

  try {
    const supabase = getSupabase();
    const capped = Math.max(1, Math.min(limit, 5000));
    const { data, error } = await supabase
      .from("shops")
      .select("id, created_at")
      .eq("status", "active")
      .eq("virtual_mode", false)
      .order("created_at", { ascending: false })
      .limit(capped);

    if (error || !data) return [];
    return data
      .filter((row): row is { id: string; created_at: string | null } => typeof row.id === "string" && isValidShopId(row.id))
      .map((row) => ({
        id: row.id,
        lastModified: row.created_at ?? null,
      }));
  } catch {
    return [];
  }
}
