"use client";

import { useState } from "react";

/** Shows a masked account number; "Show" fetches the full one for this shop on demand (admin only, logged). */
export function RevealAccountNumber({ shopId, masked }: { shopId: string; masked: string | null }) {
  const [full, setFull] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");

  if (!masked) return <>Not added</>;
  if (full) return <span className="font-mono tabular-nums select-all">{full}</span>;

  const reveal = async () => {
    setState("loading");
    try {
      const res = await fetch(`/api/admin/vendors/bank?shopId=${encodeURIComponent(shopId)}&reveal=1`, { cache: "no-store" });
      const body = await res.json();
      if (!res.ok || !body.bank?.account_number) throw new Error();
      setFull(body.bank.account_number);
      setState("idle");
    } catch {
      setState("error");
    }
  };

  return (
    <span className="inline-flex items-center gap-2">
      <span className="font-mono tabular-nums">{masked}</span>
      <button
        type="button"
        onClick={() => void reveal()}
        disabled={state === "loading"}
        className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 disabled:opacity-50"
      >
        {state === "loading" ? "Loading…" : state === "error" ? "Retry" : "Show"}
      </button>
    </span>
  );
}
