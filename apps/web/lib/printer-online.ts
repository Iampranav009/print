import type { SupabaseClient } from "@supabase/supabase-js";

/** A real printer counts as connected only if its agent heartbeat is this recent. */
export const HEARTBEAT_WINDOW_MS = 90_000;

export interface PrinterHealthRow {
  mode?: string | null;
  online?: boolean | null;
  status?: string | null;
  last_seen_at?: string | null;
}

export type PrinterProblem = "disconnected" | "hardware" | null;

/**
 * Why the shop's primary printer can't print right now, or null if it can.
 * Test-mode (virtual) printers never have a problem.
 */
export function printerProblem(
  printer: PrinterHealthRow | null | undefined,
  virtualMode: boolean,
  now = Date.now()
): PrinterProblem {
  const mode = printer?.mode ?? (virtualMode ? "test" : "real");
  if (mode === "test") return null;
  const lastSeen = printer?.last_seen_at ? new Date(printer.last_seen_at).getTime() : 0;
  if (!printer || printer.online !== true || printer.status === "offline" || !lastSeen || now - lastSeen >= HEARTBEAT_WINDOW_MS) {
    return "disconnected";
  }
  if (printer.status === "paper_jam" || printer.status === "out_of_paper") return "hardware";
  return null;
}

export const PRINTER_HEALTH_COLUMNS = "shop_id, mode, online, status, last_seen_at";

/** Primary printer (lowest id) for each shop, keyed by shop id. */
export async function primaryPrinters(supabase: SupabaseClient, shopIds: string[]) {
  const map = new Map<string, PrinterHealthRow>();
  if (!shopIds.length) return map;
  const { data } = await supabase
    .from("printers")
    .select(PRINTER_HEALTH_COLUMNS)
    .in("shop_id", shopIds)
    .order("id", { ascending: true });
  for (const row of (data ?? []) as (PrinterHealthRow & { shop_id: string })[]) {
    if (!map.has(row.shop_id)) map.set(row.shop_id, row);
  }
  return map;
}

export const PRINTER_OFFLINE_MESSAGE =
  "The printer isn't connected right now, so no payment was taken. Try again once the printer is connected.";
