"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { ConnectAppCard } from "@/components/vendor/ConnectAppCard";
import { usePolling } from "@/components/vendor/usePolling";

export default function AgentDownloadPage() {
  const [connected, setConnected] = useState(false);
  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const res = await fetch("/api/vendor/printer", { signal, cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as { status?: { agent_connected?: boolean } };
      setConnected(Boolean(json.status?.agent_connected));
    } catch {
      // Keep the last known state; the next poll retries.
    }
  }, []);
  usePolling(load, 5000);

  return (
    <div className="mx-auto max-w-3xl space-y-6 pb-12">
      <div>
        <Link href="/vendor/printer" className="text-sm font-semibold text-indigo-600">← Your printers</Link>
        <h1 className="mt-3 text-2xl font-bold text-zinc-900">HIMMER for Windows</h1>
        <p className="mt-1 text-zinc-500">Connect your shop once. Printing takes care of itself.</p>
      </div>
      <ConnectAppCard connected={connected} />
      <details className="rounded-2xl border border-zinc-200 bg-white p-5 text-sm text-zinc-600">
        <summary className="cursor-pointer font-semibold text-zinc-900">Windows 7 requirements and troubleshooting</summary>
        <p className="mt-2">Requires Windows 7 Service Pack 1 with Windows runtime updates and an installed printer driver. This legacy edition uses older software and still needs validation on your shop PC.</p>
        <p className="mt-2">If the old installer showed python314.dll or api-ms-win-core-path-l1-1-0.dll errors, use the Windows 7 download. Do not copy DLLs from download websites.</p>
      </details>
      <p className="text-sm text-zinc-500">The app stays in the Windows tray and starts after sign-in. Keep the computer awake and connected. You can close the dashboard.</p>
    </div>
  );
}
