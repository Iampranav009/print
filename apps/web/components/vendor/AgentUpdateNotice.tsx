"use client";

import { useEffect, useState } from "react";
import { Download, RefreshCw, X } from "lucide-react";
import { fetchPrinterFeed } from "@/components/vendor/printer-feed";
import { AGENT_DOWNLOADS, type AgentUpdateInfo } from "@/lib/agent-release";

const RECHECK_MS = 5 * 60_000; // a dashboard left open still learns about a fresh deploy

function useAgentUpdate(): AgentUpdateInfo | null {
  const [update, setUpdate] = useState<AgentUpdateInfo | null>(null);
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      fetchPrinterFeed<{ update?: AgentUpdateInfo | null }>(60_000)
        .then((feed) => {
          if (!cancelled) setUpdate(feed.update?.available ? feed.update : null);
        })
        .catch(() => {});
    void load();
    const timer = setInterval(load, RECHECK_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);
  return update;
}

function DownloadButtons({ update }: { update: AgentUpdateInfo }) {
  const primary =
    "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600";
  if (update.downloadUrl) {
    return (
      <a href={update.downloadUrl} download className={`${primary} bg-indigo-600 text-white hover:bg-indigo-700`}>
        <Download className="h-4 w-4" aria-hidden="true" />
        Download the update
      </a>
    );
  }
  // Apps older than 1.2 don't report which Windows build they are, so offer both.
  return (
    <div className="flex flex-wrap gap-2">
      <a href={AGENT_DOWNLOADS.windows} download className={`${primary} bg-indigo-600 text-white hover:bg-indigo-700`}>
        <Download className="h-4 w-4" aria-hidden="true" />
        Windows 10 / 11
      </a>
      <a href={AGENT_DOWNLOADS.win7} download className={`${primary} border border-indigo-600 bg-white text-indigo-700 hover:bg-indigo-50`}>
        <Download className="h-4 w-4" aria-hidden="true" />
        Windows 7
      </a>
    </div>
  );
}

const STEPS = "Close HIMMER on the shop PC, run the new file you downloaded and open it. Your shop stays connected.";

/** Pop-up on every vendor page. Closing it hides it for this browser session only. */
export function AgentUpdateModal() {
  const update = useAgentUpdate();
  const key = update ? `himmer-agent-update-dismissed:${update.latest}` : null;
  const [dismissed, setDismissed] = useState<string | null>(null);

  // The modal only renders after the client-side fetch, so reading sessionStorage here is safe.
  if (!update || !key || dismissed === key || sessionStorage.getItem(key)) return null;

  const close = () => {
    sessionStorage.setItem(key, "1");
    setDismissed(key);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center" role="dialog" aria-modal="true" aria-labelledby="agent-update-title">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-indigo-700">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="agent-update-title" className="text-lg font-semibold text-zinc-900">A new HIMMER app update has arrived</h2>
            <p className="mt-1 text-sm text-zinc-600">
              {update.current ? `Your shop PC runs version ${update.current}; ` : "Your shop PC runs an older version; "}
              the newest is {update.latest}. Updating keeps printing fast and reliable.
            </p>
          </div>
          <button type="button" onClick={close} aria-label="Remind me later" className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 focus-visible:outline-2 focus-visible:outline-indigo-600">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="mt-5"><DownloadButtons update={update} /></div>
        <p className="mt-3 text-xs text-zinc-500">{STEPS}</p>
        <button type="button" onClick={close} className="mt-4 text-sm font-medium text-zinc-500 underline underline-offset-2 hover:text-zinc-800">
          Remind me later
        </button>
      </div>
    </div>
  );
}

/** Permanent card for the Printer tab: stays until the shop PC runs the newest app. */
export function AgentUpdateCard() {
  const update = useAgentUpdate();
  if (!update) return null;
  return (
    <section role="status" className="rounded-2xl border border-indigo-200 bg-indigo-50 p-5">
      <div className="flex flex-wrap items-center gap-4">
        <div className="min-w-[220px] flex-1">
          <h2 className="text-base font-semibold text-indigo-950">Update available: HIMMER app {update.latest}</h2>
          <p className="mt-0.5 text-sm text-indigo-900/80">
            {update.current ? `This shop PC runs ${update.current}. ` : "This shop PC runs an older version. "}
            {STEPS}
          </p>
        </div>
        <DownloadButtons update={update} />
      </div>
    </section>
  );
}
