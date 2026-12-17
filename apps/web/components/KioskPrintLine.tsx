"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, Clock, Printer } from "lucide-react";
import type { KioskJob } from "./KioskStatus";

const COLORS = ["#6366f1", "#10b981", "#f97316", "#ec4899", "#0ea5e9", "#d97706", "#8b5cf6"];

function colorFor(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length];
}

export function Avatar({ name, url, size }: { name: string; url?: string | null; size: number }) {
  const [broken, setBroken] = useState(false);
  const style = { width: size, height: size, fontSize: size * 0.4 };
  if (url && !broken) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- provider photo hosts vary; next/image would need each domain allow-listed
      <img
        src={url}
        alt=""
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
        className="rounded-full object-cover bg-zinc-100 transition-all duration-500"
        style={style}
      />
    );
  }
  return (
    <div
      aria-hidden="true"
      className="rounded-full flex items-center justify-center text-white font-bold transition-all duration-500"
      style={{ ...style, background: colorFor(name) }}
    >
      {name.charAt(0).toUpperCase()}
    </div>
  );
}

// shortcut: progress is a time estimate (agent only reports printing/printed);
// upgrade if the agent ever reports per-page progress.
const WARMUP_MS = 4000;
const MS_PER_PAGE = 2500;

function useEstimatedProgress(job: KioskJob) {
  const [now, setNow] = useState(() => Date.now());
  const running = job.status === "printing";
  useEffect(() => {
    if (!running) return;
    const iv = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(iv);
  }, [running]);
  if (job.status === "printed" || job.status === "awaiting_release") return 1;
  if (!running) return 0;
  const started = new Date(job.updated_at ?? job.created_at).getTime();
  const total = WARMUP_MS + Math.max(1, job.pages ?? 1) * MS_PER_PAGE;
  return Math.min(0.95, Math.max(0.03, (now - started) / total));
}

function ProgressRing({ size, progress, done }: { size: number; progress: number; done: boolean }) {
  const r = size / 2 - 5;
  const c = 2 * Math.PI * r;
  return (
    <svg className={`absolute inset-0 -rotate-90 ${done ? "text-emerald-500" : "text-indigo-500"}`} viewBox={`0 0 ${size} ${size}`} width={size} height={size}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#e4e4e7" strokeWidth="6" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth="6"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - progress)}
        style={{ transition: "stroke-dashoffset 0.6s linear, stroke 0.4s" }}
      />
    </svg>
  );
}

// The "receiving" side: a tray that pages slide into and stack up in.
function Tray({ job, progress, big }: { job: KioskJob; progress: number; big: boolean }) {
  const printing = job.status === "printing";
  const done = progress >= 1;
  const sheets = done ? 5 : Math.round(progress * 5);
  return (
    <div
      className={`relative overflow-hidden rounded-2xl border transition-all duration-500 ${
        done
          ? "border-emerald-200 bg-emerald-50/80 shadow-xl shadow-emerald-200/50"
          : big
          ? "border-indigo-100 bg-white/70 shadow-xl shadow-indigo-200/50"
          : "border-dashed border-zinc-200 bg-white/40"
      } ${big ? "w-36 h-28" : "w-20 h-12"}`}
    >
      {/* printer slot */}
      <div className={`absolute top-0 inset-x-4 h-2 rounded-b-md ${big ? "bg-indigo-200" : "bg-zinc-200"}`} />
      {printing && (
        <div className="pl-sheet absolute top-1 left-1/2 -ml-8 w-16 h-14 rounded-md bg-white border border-zinc-200 shadow-sm">
          <div className="m-2 space-y-1.5">
            <div className="h-1 rounded bg-zinc-200" />
            <div className="h-1 rounded bg-zinc-200 w-3/4" />
            <div className="h-1 rounded bg-zinc-200 w-5/6" />
          </div>
        </div>
      )}
      {/* stack of received pages */}
      <div className="absolute bottom-2 left-1/2 -translate-x-1/2 flex flex-col-reverse items-center">
        {Array.from({ length: sheets }).map((_, i) => (
          <div
            key={i}
            className="pl-row-in rounded-sm bg-white border border-zinc-200"
            style={{ width: big ? 96 : 60, height: 4, marginTop: -1, transform: `translateX(${(i % 2 ? 1 : -1) * 2}px)` }}
          />
        ))}
      </div>
      {done && (
        <div className="pl-check absolute inset-0 flex items-center justify-center">
          <div className="w-12 h-12 rounded-full bg-emerald-500 text-white flex items-center justify-center shadow">
            <Check className="w-7 h-7" strokeWidth={3} />
          </div>
        </div>
      )}
      {!big && !done && (
        <div className="absolute inset-0 flex items-center justify-center text-zinc-300">
          <Clock className="w-6 h-6" />
        </div>
      )}
    </div>
  );
}

const STARTING_TOO_LONG_MS = 60_000;

function statusText(job: KioskJob, position: number, printerOffline: boolean) {
  if (position > 0) return { title: `#${position + 1} in line`, sub: "Prints after the ones above" };
  if (printerOffline && job.status !== "printing" && job.status !== "printed" && job.status !== "awaiting_release") {
    return {
      title: "Printer not connected",
      sub: "If it doesn't reconnect in about 2 minutes, this payment is refunded.",
    };
  }
  const pages = job.pages ? `${job.pages} page${job.pages === 1 ? "" : "s"}` : null;
  switch (job.status) {
    case "printing":
      return { title: "Printing now", sub: pages ?? "Pages are coming out" };
    case "awaiting_release":
    case "printed":
      return { title: "Ready to collect", sub: "Take your prints from the tray" };
    default:
      // First in line and the printer is connected: it should start within seconds.
      if (job.updated_at && Date.now() - new Date(job.updated_at).getTime() > STARTING_TOO_LONG_MS) {
        return { title: "Taking longer than usual", sub: "The shop can see this. If it doesn't print, you're refunded automatically." };
      }
      return { title: "Starting your print", sub: "Sending it to the printer" };
  }
}

function Row({ job, position, printerOffline }: { job: KioskJob; position: number; printerOffline: boolean }) {
  const big = position === 0;
  const progress = useEstimatedProgress(big ? job : { ...job, status: "dispatched" });
  const name = job.display_name || "Customer";
  const avatarSize = big ? 96 : 40;
  const ringSize = big ? avatarSize + 20 : 64;
  const { title, sub } = statusText(job, position, printerOffline);
  const done = big && progress >= 1;

  return (
    <div
      className={`pl-row-in flex items-center gap-5 text-left transition-all duration-500 ${
        big ? "py-3" : "py-1 opacity-75"
      }`}
    >
      {/* Left: who */}
      <div className={`flex flex-col items-center shrink-0 ${big ? "gap-2" : "gap-1"}`} style={{ width: ringSize }}>
        <div className="relative flex items-center justify-center" style={{ width: ringSize, height: big ? ringSize : avatarSize }}>
          {big && (
            <div
              aria-hidden="true"
              className={`pl-breathe absolute -inset-4 rounded-full blur-2xl ${done ? "bg-emerald-300/40" : "bg-indigo-300/35"}`}
            />
          )}
          {big && <ProgressRing size={ringSize} progress={progress} done={done} />}
          <div className={`relative ${big && job.status === "printing" ? "pl-breathe" : ""}`}>
            <Avatar name={name} url={job.avatar_url} size={avatarSize} />
          </div>
        </div>
        <span className={`font-semibold text-zinc-900 truncate max-w-full ${big ? "text-xl" : "text-sm"}`}>{name}</span>
      </div>

      {/* Middle: flow from person to tray */}
      <div className={`flex-1 min-w-0 flex flex-col ${big ? "gap-2" : "gap-0.5"}`}>
        <div className={`font-bold tracking-tight ${done ? "text-emerald-700" : "text-zinc-900"} ${big ? "text-2xl" : "text-base"}`}>
          {title}
        </div>
        <div className={`text-zinc-500 ${big ? "text-lg" : "text-sm"}`}>{sub}</div>
        {big && !done && (
          <div className="relative h-2 rounded-full bg-zinc-100 overflow-hidden mt-1">
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-indigo-500"
              style={{ width: `${progress * 100}%`, transition: "width 0.6s linear" }}
            />
            <div className="pl-shimmer absolute inset-0" />
          </div>
        )}
      </div>

      {/* Right: receiving tray */}
      <Tray job={big ? job : { ...job, status: "dispatched" }} progress={big ? progress : 0} big={big} />
    </div>
  );
}

// Smoothly slide rows to their new spot when the line moves up (FLIP).
function useFlip(ids: string[]) {
  const nodes = useRef(new Map<string, HTMLDivElement>());
  const prevTops = useRef(new Map<string, number>());
  const key = ids.join(",");
  useLayoutEffect(() => {
    nodes.current.forEach((el, id) => {
      const top = el.getBoundingClientRect().top;
      const prev = prevTops.current.get(id);
      if (prev !== undefined && prev !== top) {
        el.style.transition = "none";
        el.style.transform = `translateY(${prev - top}px)`;
        void el.offsetHeight;
        el.style.transition = "transform 0.6s cubic-bezier(0.22, 1, 0.36, 1)";
        el.style.transform = "";
      }
      prevTops.current.set(id, top);
    });
  }, [key]);
  return (id: string) => (el: HTMLDivElement | null) => {
    if (el) nodes.current.set(id, el);
    else nodes.current.delete(id);
  };
}

const MAX_VISIBLE = 4;

export function KioskPrintLine({
  active,
  queue,
  returnCountdown,
  printerOffline = false,
}: {
  active: KioskJob;
  queue: KioskJob[];
  returnCountdown?: number | null;
  printerOffline?: boolean;
}) {
  const rows = [active, ...queue.filter((j) => j.id !== active.id)];
  const visible = rows.slice(0, MAX_VISIBLE);
  const hidden = rows.length - visible.length;
  const refFor = useFlip(visible.map((j) => j.id));

  return (
    <div className="w-full max-w-xl mx-auto px-6 py-6 flex flex-col gap-2" role="status" aria-live="polite">
      <div className="flex flex-col items-center gap-1 mb-2">
        <div className="flex items-center gap-2 text-zinc-500">
          <Printer className="w-5 h-5" />
          <span className="text-sm font-semibold uppercase tracking-wider">Print line</span>
        </div>
        {rows.length > 1 && (
          <span className="text-xs text-zinc-400">{rows.length} in line · first paid, first printed</span>
        )}
      </div>
      {visible.map((job, i) => (
        <div key={job.id} ref={refFor(job.id)}>
          <div className="pl-float" style={{ animationDelay: `${i * -1.1}s` }}>
            <Row job={job} position={i} printerOffline={printerOffline} />
          </div>
        </div>
      ))}
      {hidden > 0 && <p className="text-center text-sm text-zinc-500">+{hidden} more waiting</p>}
      {typeof returnCountdown === "number" && returnCountdown > 0 && (
        <p className="text-center text-sm text-emerald-700 font-medium">
          {queue.length ? "Next print" : "Back to the QR"} in {returnCountdown}s
        </p>
      )}
    </div>
  );
}
