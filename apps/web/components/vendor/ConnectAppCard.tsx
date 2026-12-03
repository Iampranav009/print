"use client";

import { useState } from "react";
import { CheckCircle2, Copy, Download, Link2, Loader2 } from "lucide-react";

interface Props {
  /** True when the HIMMER app on the shop PC is online. */
  connected: boolean;
}

const LINK_ENDPOINTS = ["/api/vendor/connection-link", "/api/vendor/agent/pair-link"];

/** Download + connect steps for the HIMMER shop app. Shared by the Printer page and /vendor/agent-download. */
export function ConnectAppCard({ connected }: Props) {
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  function checkDownload(event: React.MouseEvent<HTMLAnchorElement>) {
    // Only reject positively identified old Windows versions; phones may download to move the file to the shop PC.
    const version = /Windows NT (\d+)\.(\d+)/.exec(navigator.userAgent);
    if (version && Number(version[1]) < 10) {
      event.preventDefault();
      setError("This download needs Windows 10/11 (64-bit). For Windows 7 SP1, use the Windows 7 download.");
    }
  }

  async function createLink() {
    setBusy(true);
    setError("");
    setCopied(false);
    let lastError = "Could not reach HIMMER. Check your internet connection and try again.";
    for (const endpoint of LINK_ENDPOINTS) {
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          headers: { Accept: "application/json" },
        });
        const isJson = (response.headers.get("content-type") || "").includes("application/json");
        const result: { link?: string; error?: string } = isJson ? await response.json() : {};
        if (response.ok && result.link) {
          setLink(result.link);
          setBusy(false);
          return;
        }
        lastError = result.error || `Could not create the connection link (${response.status}).`;
        if (response.status < 500) break;
      } catch {
        // Try the alternate same-origin route before failing.
      }
    }
    setError(lastError);
    setBusy(false);
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setError("Select the link above and copy it manually.");
    }
  }

  const steps = (
    <ol className="space-y-5">
      <li className="flex gap-4">
        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-sm font-bold text-white">1</span>
        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <p className="font-semibold text-zinc-900">Download the app on the shop PC</p>
            <p className="text-sm text-zinc-500">Pick the version that matches the Windows on that computer.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <a
              href="/downloads/HIMMER-Setup.exe"
              download
              onClick={checkDownload}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-center text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
            >
              <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
              Download for Windows 10 / 11
            </a>
            <a
              href="/downloads/HIMMER-Windows7-Setup.exe"
              download
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-indigo-600 bg-white px-4 py-3 text-center text-sm font-semibold text-indigo-700 hover:bg-indigo-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
            >
              <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
              Download for Windows 7
            </a>
          </div>
          <p className="text-xs text-zinc-500">
            Windows may warn about an unknown publisher because this release is not signed yet. Choose{" "}
            <b>More info</b>, then <b>Run anyway</b>.
          </p>
        </div>
      </li>

      <li className="flex gap-4">
        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-sm font-bold text-white">2</span>
        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <p className="font-semibold text-zinc-900">Link the app to your shop</p>
            <p className="text-sm text-zinc-500">Open HIMMER, then paste your private connection link into it.</p>
          </div>
          <button
            type="button"
            onClick={createLink}
            disabled={busy}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-zinc-200 bg-white px-5 py-2.5 text-sm font-semibold text-zinc-800 shadow-sm hover:bg-zinc-50 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Link2 className="h-4 w-4" aria-hidden="true" />}
            {busy ? "Preparing…" : link ? "Create a new link" : "Get my connection link"}
          </button>
          {link && (
            <div className="space-y-2">
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  aria-label="Shop connection link"
                  readOnly
                  value={link}
                  onFocus={(e) => e.target.select()}
                  className="min-w-0 flex-1 rounded-lg border border-zinc-200 bg-zinc-50 p-3 font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={copyLink}
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-zinc-900 px-4 text-sm font-semibold text-white hover:bg-zinc-700"
                >
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
              <p className="text-xs text-zinc-500">
                Private to your shop. It works once and expires in 10 minutes. Connecting replaces this shop&apos;s previous app connection.
              </p>
            </div>
          )}
        </div>
      </li>

      <li className="flex gap-4">
        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-sm font-bold text-white">3</span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-zinc-900">Choose your printer</p>
          <p className="text-sm text-zinc-500">
            {connected
              ? "The app is connected. Pick your printer below."
              : "This page updates by itself once the app connects. Keep the app open and the PC awake."}
          </p>
        </div>
      </li>
    </ol>
  );

  const errorBox = error ? (
    <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
      {error}
    </p>
  ) : null;

  if (connected) {
    return (
      <details className="group rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 shadow-sm">
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 text-sm">
          <span className="flex items-center gap-2 font-semibold text-emerald-800">
            <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
            HIMMER app is connected
          </span>
          <span className="text-emerald-800 underline">Set up another PC or reinstall</span>
        </summary>
        <div className="mt-5 border-t border-emerald-200 pt-5">
          {steps}
          {errorBox}
        </div>
      </details>
    );
  }

  return (
    <section id="connect-app" className="rounded-2xl border border-indigo-200 bg-white p-6 shadow-sm">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-zinc-900">Connect your shop PC</h2>
          <p className="mt-1 text-sm text-zinc-500">
            Install the HIMMER app once on the computer that is connected to your printer. No other hardware is needed.
          </p>
        </div>
        <span className="inline-flex items-center gap-2 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
          <span className="h-2 w-2 animate-pulse rounded-full bg-amber-500" aria-hidden="true" />
          Waiting for the app
        </span>
      </div>
      {steps}
      {errorBox}
    </section>
  );
}
