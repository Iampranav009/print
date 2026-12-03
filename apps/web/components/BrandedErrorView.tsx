"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle, RotateCcw, Home } from "lucide-react";

interface BrandedErrorViewProps {
  error: Error & { digest?: string };
  reset: () => void;
  title?: string;
  description?: string;
  homeHref?: string;
  homeLabel?: string;
}

export function BrandedErrorView({
  error,
  reset,
  title = "Something went wrong",
  description = "An unexpected error occurred while loading this page. Your documents and payment state are safe.",
  homeHref = "/",
  homeLabel = "Go home",
}: BrandedErrorViewProps) {
  useEffect(() => {
    console.error("[error-boundary]", { digest: error?.digest, name: error?.name });
  }, [error]);

  return (
    <div className="min-h-[70vh] flex items-center justify-center p-6 bg-zinc-50">
      <div className="max-w-md w-full bg-white border border-zinc-200 rounded-2xl p-7 text-center shadow-sm space-y-5">
        <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto">
          <AlertTriangle className="w-6 h-6" aria-hidden="true" />
        </div>
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-widest text-indigo-600">
            HIMMER
          </p>
          <h1 className="text-xl font-bold text-zinc-900">{title}</h1>
          <p className="text-sm text-zinc-500 leading-relaxed">{description}</p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
          <button
            type="button"
            onClick={reset}
            className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition-colors"
          >
            <RotateCcw className="w-4 h-4" aria-hidden="true" />
            Try again
          </button>
          <Link
            href={homeHref}
            className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-zinc-200 hover:bg-zinc-50 text-zinc-700 text-sm font-semibold transition-colors"
          >
            <Home className="w-4 h-4" aria-hidden="true" />
            {homeLabel}
          </Link>
        </div>
      </div>
    </div>
  );
}
