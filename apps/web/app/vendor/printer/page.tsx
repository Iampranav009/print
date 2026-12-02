import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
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

  const data = await getVendorPrinterData(shopId);

  const initialData: PrinterClientProps["initialData"] = {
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
