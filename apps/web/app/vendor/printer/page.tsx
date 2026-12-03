import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isAdmin } from "@/lib/admin";
import { getVendorPrinterData, getVendorShopId } from "@/lib/vendor-server";
import { PrinterClient, type PrinterClientProps } from "./printer-client";

export default async function VendorPrinterPage() {
  const authed = await createClient();
  const {
    data: { user },
  } = await authed.auth.getUser();

  if (!user) {
    redirect("/vendor/login?next=/vendor/printer");
  }

  const shopId = await getVendorShopId(user.id);
  if (!shopId) {
    redirect("/vendor/onboarding");
  }

  let data;
  try {
    data = await getVendorPrinterData(shopId);
  } catch (err) {
    console.error("[vendor/printer] getVendorPrinterData failed:", err);
    return (
      <div className="max-w-md mx-auto my-12 bg-white rounded-2xl border border-zinc-200 p-6 text-center space-y-2">
        <h1 className="text-lg font-semibold text-zinc-900">Printer status unavailable</h1>
        <p className="text-sm text-zinc-500">
          Could not load your printer configuration right now. Please refresh to retry.
        </p>
      </div>
    );
  }

  const initialData: PrinterClientProps["initialData"] = {
    can_toggle_mode: isAdmin(user),
    shop: data.shop,
    printer: data.printer
      ? {
          ...data.printer,
          mode: (data.printer.mode === "test" || data.printer.mode === "real"
            ? data.printer.mode
            : data.shop.virtual_mode
            ? "test"
            : "real") as "test" | "real",
          connection_type:
            (data.printer.connection_type as "wifi" | "usb" | "network" | null) ?? null,
          online: !!data.printer.online,
          discovered_printers: data.discovered_printers,
          discovered_at: data.discovered_at,
        }
      : null,
    status: {
      mode: data.status.mode,
      online: !!data.status.online,
      printer_status: data.status.printer_status,
      agent_connected: data.status.agent_connected,
      last_seen_at: data.status.last_seen_at,
      heartbeat_window_seconds: data.status.heartbeat_window_seconds,
    },
    soundSettings: data.soundSettings,
    agent: data.agent,
    discovered_printers: data.discovered_printers,
    discovered_at: data.discovered_at,
  };

  return <PrinterClient initialData={initialData} />;
}
