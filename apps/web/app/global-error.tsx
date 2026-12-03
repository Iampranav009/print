"use client";

import { useEffect } from "react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[global-error]", { digest: error?.digest, name: error?.name });
  }, [error]);

  return (
    <html lang="en">
      <body className="min-h-screen bg-zinc-50 text-zinc-900 flex items-center justify-center p-6 font-sans antialiased">
        <div className="max-w-md w-full bg-white border border-zinc-200 rounded-2xl p-7 text-center shadow-sm space-y-5">
          <p className="text-xs font-bold uppercase tracking-widest text-indigo-600">
            HIMMER
          </p>
          <h1 className="text-xl font-bold text-zinc-900">
            We couldn&apos;t load this page
          </h1>
          <p className="text-sm text-zinc-500 leading-relaxed">
            Please refresh the page or return home. If you just completed a payment, check your print history.
          </p>
          <div className="flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              onClick={reset}
              className="flex-1 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition-colors"
            >
              Try again
            </button>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- global-error renders outside Next router and requires a full navigation reset */}
            <a
              href="/"
              className="flex-1 px-4 py-2.5 rounded-xl border border-zinc-200 hover:bg-zinc-50 text-zinc-700 text-sm font-semibold transition-colors"
            >
              Go home
            </a>
          </div>
        </div>
      </body>
    </html>
  );
}
