"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { Printer } from "lucide-react";
import { usePolling } from "@/components/vendor/usePolling";
import { fetchPrinterFeed } from "@/components/vendor/printer-feed";

export interface PrinterStatusData {
  mode: "test" | "real";
  online: boolean;
  printer_status?: string | null;
  connection_type?: string | null;
  last_seen_at?: string | null;
  printer_name?: string | null;
  agent_connected?: boolean;
}

interface PrinterStatusPillProps {
  status?: PrinterStatusData | null;
  /** Whether clicking the pill routes to /vendor/printer (default: true) */
  isLink?: boolean;
  className?: string;
}

export function PrinterStatusPill({
  status: initialStatus,
  isLink = true,
  className = "",
}: PrinterStatusPillProps) {
  const [polledStatus, setPolledStatus] = useState<PrinterStatusData | null>(null);
  const status = initialStatus !== undefined ? initialStatus : polledStatus;

  // If status is not provided via prop, poll (visible tab only, shared request).
  const fetchStatus = useCallback(async () => {
    if (initialStatus !== undefined) return;
    try {
      const data = await fetchPrinterFeed<{
        status?: { mode?: "test" | "real"; online?: boolean; printer_status?: string | null; last_seen_at?: string | null; agent_connected?: boolean };
        shop?: { virtual_mode?: boolean };
        printer?: { status?: string | null; connection_type?: string | null; bw_os_printer_name?: string | null; os_printer_name?: string | null } | null;
      }>();
      setPolledStatus({
        mode: data.status?.mode ?? (data.shop?.virtual_mode ? "test" : "real"),
        online: !!data.status?.online,
        printer_status: data.status?.printer_status ?? data.printer?.status ?? null,
        connection_type: data.printer?.connection_type ?? null,
        last_seen_at: data.status?.last_seen_at ?? null,
        printer_name: data.printer?.bw_os_printer_name || data.printer?.os_printer_name || null,
        agent_connected: !!data.status?.agent_connected,
      });
    } catch {
      setPolledStatus(null);
    }
  }, [initialStatus]);
  usePolling(fetchStatus, 10_000);

  // Derive visual state
  const isTest = status?.mode === "test";
  const isConfigured = Boolean(status?.printer_name || status?.connection_type || status?.online);
  const isOnline = Boolean(status?.online);
  const hwStatus = status?.printer_status;

  let badgeClass = "bg-zinc-100 text-zinc-600 border-zinc-200/60";
  let label = "Checking...";
  let dotOrIcon: React.ReactNode = (
    <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 shrink-0" />
  );

  if (status) {
    if (isTest) {
      badgeClass = "bg-indigo-100 text-indigo-700 border-indigo-200/60";
      label = "Test mode";
      dotOrIcon = <Printer className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
    } else if (!isConfigured) {
      badgeClass = "bg-zinc-100 text-zinc-600 border-zinc-200/60";
      label = status.agent_connected ? "Choose a printer" : "Connect shop app";
      dotOrIcon = <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 shrink-0" />;
    } else if (hwStatus === "paper_jam") {
      badgeClass = "bg-amber-100 text-amber-800 border-amber-200/60";
      label = "Paper jam";
      dotOrIcon = <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0 animate-pulse" />;
    } else if (hwStatus === "out_of_paper") {
      badgeClass = "bg-amber-100 text-amber-800 border-amber-200/60";
      label = "Out of paper";
      dotOrIcon = <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0 animate-pulse" />;
    } else if (isOnline) {
      badgeClass = "bg-emerald-100 text-emerald-700 border-emerald-200/60";
      label = "Online";
      dotOrIcon = <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />;
    } else {
      badgeClass = "bg-red-100 text-red-700 border-red-200/60";
      label = "Offline";
      dotOrIcon = <span className="w-2 h-2 rounded-full bg-red-500 shrink-0 animate-pulse" />;
    }
  }

  const content = (
    <div
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border transition-all ${badgeClass} ${className}`}
      title={isTest ? "Virtual printer — always ready" : isOnline ? "Printer is reachable" : "Printer not responding"}
    >
      {dotOrIcon}
      <span>{label}</span>
    </div>
  );

  if (isLink) {
    return (
      <Link
        href="/vendor/printer"
        className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 rounded-full transition-transform active:scale-95"
        aria-label={`Printer status: ${label}. Click to view printer settings.`}
      >
        {content}
      </Link>
    );
  }

  return content;
}
