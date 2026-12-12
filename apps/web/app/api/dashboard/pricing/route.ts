import { getSupabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/admin";
import { isValidUuid, safeParseJson } from "@/lib/upload-security";
import { NextRequest } from "next/server";

export async function POST(req: NextRequest) {
  const gate = await requireAdmin();
  if (gate.error) {
    return Response.json({ error: gate.error }, { status: gate.status });
  }

  const parsed = await safeParseJson(req);
  if (!parsed.ok) return parsed.response;
  const {
    shopId,
    bw_page_paise,
    color_page_paise,
    a3_multiplier,
    duplex_factor,
    min_charge_paise,
    media_type_surcharges,
  } = parsed.data as {
    shopId?: unknown;
    bw_page_paise?: unknown;
    color_page_paise?: unknown;
    a3_multiplier?: unknown;
    duplex_factor?: unknown;
    min_charge_paise?: unknown;
    media_type_surcharges?: unknown;
  };

  if (!isValidUuid(shopId)) {
    return Response.json({ error: "Valid shopId (UUID) required" }, { status: 400 });
  }
  if (
    typeof bw_page_paise !== "number" || !Number.isFinite(bw_page_paise) || bw_page_paise < 0 || bw_page_paise > 100_000 ||
    typeof color_page_paise !== "number" || !Number.isFinite(color_page_paise) || color_page_paise < 0 || color_page_paise > 100_000 ||
    typeof min_charge_paise !== "number" || !Number.isFinite(min_charge_paise) || min_charge_paise < 0 || min_charge_paise > 100_000 ||
    typeof a3_multiplier !== "number" || !Number.isFinite(a3_multiplier) || a3_multiplier < 1 || a3_multiplier > 10 ||
    typeof duplex_factor !== "number" || !Number.isFinite(duplex_factor) || duplex_factor < 0.1 || duplex_factor > 2
  ) {
    return Response.json({ error: "Pricing values out of allowed range" }, { status: 400 });
  }

  const supabase = getSupabase();

  const update: Record<string, unknown> = {
    bw_page_paise,
    color_page_paise,
    a3_multiplier,
    duplex_factor,
    min_charge_paise,
  };

  if (media_type_surcharges !== undefined && media_type_surcharges !== null) {
    const entries = typeof media_type_surcharges === "object" && !Array.isArray(media_type_surcharges)
      ? Object.entries(media_type_surcharges as Record<string, unknown>)
      : null;
    if (!entries || entries.length > 20 || !entries.every(([k, v]) =>
      k.length <= 40 && typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100_000)) {
      return Response.json({ error: "media_type_surcharges must map media names to non-negative numbers" }, { status: 400 });
    }
    update.media_type_surcharges = Object.fromEntries(entries);
  }

  const { error } = await supabase
    .from("pricing")
    .update(update)
    .eq("shop_id", shopId);

  if (error) {
    return Response.json({ error: "Failed to update pricing" }, { status: 500 });
  }

  return Response.json({ ok: true });
}
