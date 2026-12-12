import { getSupabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/admin";
import { isValidUuid, safeParseJson } from "@/lib/upload-security";
import type { PrinterCapabilities } from "@printbuddy/shared";
import { NextRequest } from "next/server";

const FULL_DEFAULT: PrinterCapabilities = {
  color: true,
  sides: ["one-sided", "two-sided-long-edge", "two-sided-short-edge"],
  media: ["A4", "A3", "A5", "Legal", "Letter"],
  media_types: ["plain", "glossy", "cardstock"],
  number_up: [1, 2, 4, 6, 9],
  quality: ["draft", "normal", "high"],
  finishings: ["staple", "punch"],
  collate: true,
  reverse: true,
  scaling: ["none", "fit-to-page", "shrink-to-fit"],
  max_copies: 99,
};

export async function POST(req: NextRequest) {
  const gate = await requireAdmin();
  if (gate.error) {
    return Response.json({ error: gate.error }, { status: gate.status });
  }

  const parsed = await safeParseJson(req);
  if (!parsed.ok) return parsed.response;
  const { shopId, action, capabilities } = parsed.data as {
    shopId: string;
    action: "set_manual" | "reset";
    capabilities?: PrinterCapabilities;
  };

  if (!isValidUuid(shopId)) {
    return Response.json({ error: "Valid shopId (UUID) required" }, { status: 400 });
  }

  const supabase = getSupabase();

  if (action === "set_manual") {
    if (!capabilities || typeof capabilities !== "object" || Array.isArray(capabilities) || JSON.stringify(capabilities).length > 20_000) {
      return Response.json({ error: "capabilities object required for set_manual" }, { status: 400 });
    }
    const { error } = await supabase
      .from("printers")
      .update({
        capabilities,
        capabilities_source: "manual",
        capabilities_updated_at: new Date().toISOString(),
      })
      .eq("shop_id", shopId);

    if (error) {
      return Response.json({ error: "Failed to save capabilities" }, { status: 500 });
    }
    return Response.json({ ok: true, source: "manual" });
  }

  if (action === "reset") {
    const { data: printer } = await supabase
      .from("printers")
      .select("capabilities, capabilities_source")
      .eq("shop_id", shopId)
      .limit(1)
      .single();

    const resetSource =
      printer?.capabilities_source === "manual" ? "default" : printer?.capabilities_source ?? "default";

    const { error } = await supabase
      .from("printers")
      .update({
        capabilities: FULL_DEFAULT,
        capabilities_source: resetSource === "manual" ? "default" : resetSource,
        capabilities_updated_at: new Date().toISOString(),
      })
      .eq("shop_id", shopId);

    if (error) {
      return Response.json({ error: "Failed to reset capabilities" }, { status: 500 });
    }
    return Response.json({ ok: true, source: resetSource });
  }

  return Response.json({ error: `Unknown action: ${action}` }, { status: 400 });
}
