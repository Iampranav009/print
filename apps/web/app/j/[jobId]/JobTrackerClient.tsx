"use client";

import { useState, useEffect, useRef, useSyncExternalStore } from "react";
import Link from "next/link";
import {
  Loader2,
  CheckCircle2,
  XCircle,
  Clock,
  Printer,
  WifiOff,
  RefreshCw,
  AlertCircle,
} from "lucide-react";

type JobStatus =
  | "queued"
  | "downloading"
  | "printing"
  | "awaiting_release"
  | "released"
  | "printed"
  | "done"
  | "payment_pending"
  | "payment_failed"
  | "print_failed"
  | "cancelled"
  | "priced"
  | "awaiting_payment"
  | "paid"
  | "dispatched"
  | "refunded"
  | "expired";

interface Job {
  id: string;
  shop_id: string;
  status: JobStatus;
  payment_method?: "online" | "cash";
  price_paise: number;
  pages: number;
  copies: number;
  color: boolean;
  paper: string;
  duplex: boolean;
  orientation: string;
  razorpay_order_id: string | null;
  created_at: string;
  updated_at: string;
  queueAhead: number;
  estimatedWaitMinutes: number;
  refundStatus: string | null;
  printerConnected?: boolean;
}

const TERMINAL: JobStatus[] = [
  "done",
  "printed",
  "released",
  "payment_failed",
  "cancelled",
  "refunded",
  "expired",
];
const POLL_INTERVAL = 4000;
// Right after payment the status moves fast (paid -> printing -> printed), so poll quicker for a minute.
const FAST_POLL_INTERVAL = 2000;
const FAST_POLL_WINDOW = 60_000;
const SLOW_THRESHOLD_MS = 3 * 60 * 1000;

function formatPaise(p: number) {
  return `₹${(p / 100).toFixed(2)}`;
}

function getStatusConfig(status: JobStatus, paymentMethod: "online" | "cash" = "online") {
  switch (status) {
    case "payment_pending":
    case "awaiting_payment":
      return {
        icon: <Clock className="w-10 h-10 text-amber-500" />,
        headline: paymentMethod === "cash" ? "Waiting for cash confirmation" : "Confirming payment…",
        sub: paymentMethod === "cash"
          ? "Please pay at the counter. Your print will enter the queue when the shop confirms receipt."
          : "Waiting for your bank to confirm. This usually takes under a minute.",
        color: "amber",
      };
    case "queued":
    case "priced":
    case "paid":
      return {
        icon: <Clock className="w-10 h-10 text-zinc-400" />,
        headline: "Job queued",
        sub: "The print shop will pick this up shortly.",
        color: "zinc",
      };
    case "downloading":
      return {
        icon: <Loader2 className="w-10 h-10 text-blue-500 animate-spin" />,
        headline: "Preparing your file…",
        sub: "Sending your document to the printer.",
        color: "blue",
      };
    case "dispatched":
    case "awaiting_release":
      return {
        icon: <Clock className="w-10 h-10 text-indigo-600" />,
        headline: "Your print is in line",
        sub: `${paymentMethod === "cash" ? "Cash received" : "Payment confirmed"}. We’ll update you when printing begins.`,
        color: "blue",
      };
    case "printing":
      return {
        icon: <Printer className="w-10 h-10 text-blue-600 animate-pulse" />,
        headline: "Printing now…",
        sub: "Your document is printing automatically. Collect it from the printer tray once done.",
        color: "blue",
      };
    case "released":
    case "printed":
    case "done":
      return {
        icon: (
          <div className="w-20 h-20 rounded-full bg-emerald-100 dark:bg-emerald-900/40 flex items-center justify-center">
            <CheckCircle2 className="w-11 h-11 text-emerald-600 dark:text-emerald-400" />
          </div>
        ),
        headline: "Printed! Collect from tray",
        sub: "Your document has printed. Thanks for using HIMMER!",
        color: "emerald",
      };
    case "payment_failed":
      return {
        icon: <XCircle className="w-10 h-10 text-red-500" />,
        headline: "Payment failed",
        sub: "Your payment wasn't completed. You can try again with a new order.",
        color: "red",
      };
    case "print_failed":
      return {
        icon: <XCircle className="w-10 h-10 text-red-500" />,
        headline: "Print failed",
        sub: "Something went wrong at the printer. We’re checking your refund.",
        color: "red",
      };
    case "refunded":
      return {
        icon: <CheckCircle2 className="w-10 h-10 text-emerald-600" />,
        headline: "Refund processed",
        sub: "Cashfree confirmed your refund. Your bank may take time to show the credit.",
        color: "emerald",
      };
    case "expired":
      return {
        icon: <XCircle className="w-10 h-10 text-zinc-400" />,
        headline: "Order expired",
        sub: "This order wasn’t paid in time, so we deleted the file.",
        color: "zinc",
      };
    case "cancelled":
      return {
        icon: <XCircle className="w-10 h-10 text-zinc-400" />,
        headline: "Order cancelled",
        sub: "This order was cancelled.",
        color: "zinc",
      };
    default:
      return {
        icon: <Loader2 className="w-10 h-10 text-zinc-400 animate-spin" />,
        headline: "Checking status…",
        sub: "",
        color: "zinc",
      };
  }
}

function subscribeOnlineStatus(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

export function JobTrackerClient({ jobId }: { jobId: string }) {
  const [job, setJob] = useState<Job | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const isOffline = useSyncExternalStore(
    subscribeOnlineStatus,
    () => !navigator.onLine,
    () => false
  );
  const [isSlow, setIsSlow] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const slowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevStatusRef = useRef<JobStatus | null>(null);
  const pollingRef = useRef(true);

  useEffect(() => {
    if (!jobId) return;
    pollingRef.current = true;

    async function poll() {
      if (!jobId || !pollingRef.current) return;
      try {
        const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`);
        if (!res.ok) {
          if (res.status === 401) {
            window.location.href = `/login?next=${encodeURIComponent(`/j/${jobId}`)}`;
            pollingRef.current = false;
            return;
          }
          if (res.status === 403) {
            setFetchError("You do not have permission to view this print job.");
            pollingRef.current = false;
            return;
          }
          if (res.status === 400 || res.status === 404) {
            setFetchError("Job not found.");
            pollingRef.current = false;
            return;
          }
          throw new Error("fetch_error");
        }
        const { job: fetched }: { job: Job } = await res.json();
        setJob(fetched);
        setFetchError(null);

        if (TERMINAL.includes(fetched.status)) {
          pollingRef.current = false;
          if (slowTimerRef.current) clearTimeout(slowTimerRef.current);
          return;
        }

        if (prevStatusRef.current !== fetched.status) {
          prevStatusRef.current = fetched.status;
          setIsSlow(false);
          if (slowTimerRef.current) clearTimeout(slowTimerRef.current);
          slowTimerRef.current = setTimeout(() => setIsSlow(true), SLOW_THRESHOLD_MS);
        }
      } catch {
        // silent — offline banner shows
      }
      if (pollingRef.current) {
        timerRef.current = setTimeout(() => void poll(), Date.now() - startedAt < FAST_POLL_WINDOW ? FAST_POLL_INTERVAL : POLL_INTERVAL);
      }
    }

    const startedAt = Date.now();
    void poll();
    return () => {
      pollingRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
      if (slowTimerRef.current) clearTimeout(slowTimerRef.current);
    };
  }, [jobId]);

  if (!jobId || (!job && !fetchError)) {
    return (
      <main className="flex flex-1 items-center justify-center p-6">
        <Loader2 className="w-6 h-6 animate-spin text-zinc-400" />
      </main>
    );
  }

  if (fetchError) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center p-8 text-center gap-4">
        <div className="w-14 h-14 rounded-full bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center">
          <AlertCircle className="w-7 h-7 text-zinc-400" />
        </div>
        <div>
          <h1 className="text-xl font-semibold">Order unavailable</h1>
          <p className="text-sm text-zinc-500 mt-1">{fetchError}</p>
        </div>
        <Link
          href="/app/history"
          className="mt-2 inline-flex items-center justify-center rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 px-5 py-2.5 text-sm font-semibold"
        >
          Go to History
        </Link>
      </main>
    );
  }

  const baseCfg = getStatusConfig(job!.status, job!.payment_method);
  const isCash = job!.payment_method === "cash";
  const waitingToPrint = job!.status === "dispatched" || job!.status === "awaiting_release";
  // Only promise "starting" when the shop's printer is actually connected and nobody is ahead.
  const cfg = !waitingToPrint ? baseCfg
    : job!.printerConnected === false ? {
        ...baseCfg,
        icon: <WifiOff className="w-10 h-10 text-amber-500" />,
        headline: "Waiting for the shop's printer",
        sub: isCash
          ? "The printer isn't connected right now. If it doesn't reconnect soon, ask the shop for your money back."
          : "The printer isn't connected right now. If it doesn't reconnect within a few minutes, your payment is refunded automatically.",
        color: "amber",
      }
    : job!.queueAhead === 0 ? {
        ...baseCfg,
        headline: "Starting your print",
        sub: `${isCash ? "Cash received" : "Payment confirmed"}. Sending it to the printer now.`,
      }
    : baseCfg;
  const isTerminal = TERMINAL.includes(job!.status);
  const isPrinted =
    job!.status === "printed" ||
    job!.status === "released" ||
    job!.status === "done";

  return (
    <>
      {isOffline && (
        <div
          role="alert"
          className="fixed top-0 inset-x-0 z-50 flex items-center justify-center gap-2 bg-amber-500 text-white text-sm py-2.5 px-4"
        >
          <WifiOff className="w-4 h-4 flex-shrink-0" />
          You&apos;re offline — retrying when connection restores
        </div>
      )}

      <main
        className="flex flex-1 flex-col max-w-lg mx-auto w-full px-4 pb-10 gap-4"
        style={{ paddingTop: isOffline ? "60px" : "28px" }}
      >
        <div
          className={`rounded-3xl p-7 text-center border shadow-sm ${
            isPrinted
              ? "bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800"
              : "bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800"
          }`}
        >
          <div className="flex justify-center mb-5">{cfg.icon}</div>
          <h1 className="text-2xl font-bold text-zinc-900 dark:text-zinc-50 leading-tight">
            {cfg.headline}
          </h1>
          {cfg.sub && (
            <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-2 leading-relaxed">
              {cfg.sub}
            </p>
          )}
          {["dispatched", "awaiting_release"].includes(job!.status) && job!.queueAhead > 0 && (
            <div className="mt-5 rounded-2xl bg-indigo-50 px-4 py-3 text-sm text-indigo-900" role="status" aria-live="polite">
              <p className="font-semibold">{job!.queueAhead} {job!.queueAhead === 1 ? "print" : "prints"} ahead of yours</p>
              <p className="mt-1">Estimated wait: about {job!.estimatedWaitMinutes} {job!.estimatedWaitMinutes === 1 ? "minute" : "minutes"}.</p>
            </div>
          )}
          {job!.status === "print_failed" && (
            <div className="mt-5 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status" aria-live="polite">
              {job!.refundStatus === "pending" ? "Refund requested with Cashfree. We’re checking its progress." :
                job!.refundStatus === "failed" ? "The refund could not be processed automatically. Please contact the shop for help." :
                "We’re checking the refund request. This screen will update automatically."}
            </div>
          )}
        </div>

        {isSlow && !isTerminal && (
          <div
            role="status"
            className="flex items-center gap-3 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 rounded-2xl p-4 text-sm"
          >
            <Clock className="w-5 h-5 flex-shrink-0" />
            <span>
              {isCash
                ? "Taking longer than usual. The shop can see your print; ask them if it doesn't start soon."
                : "Taking longer than usual. The shop can see your print. If it doesn't print, your payment is refunded automatically."}
            </span>
          </div>
        )}

        <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl overflow-hidden shadow-sm">
          <Row label="Pages" value={`${job!.pages} × ${job!.copies} cop${job!.copies !== 1 ? "ies" : "y"}`} />
          <Row label="Type" value={job!.color ? "Colour" : "Black & white"} />
          <Row label="Paper" value={job!.paper} />
          <Row label="Sides" value={job!.duplex ? "Double-sided" : "Single-sided"} />
          <Row label="Orientation" value={job!.orientation === "portrait" ? "Portrait" : "Landscape"} />
          <Row label="Amount paid" value={formatPaise(job!.price_paise)} bold />
        </div>

        {job!.status === "payment_failed" && job!.shop_id && (
          <Link
            href={`/app/print?shop=${job!.shop_id}`}
            style={{ touchAction: "manipulation" }}
            className="block w-full min-h-[54px] bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 font-semibold rounded-2xl text-base text-center leading-[54px] active:bg-zinc-700 dark:active:bg-zinc-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 dark:focus-visible:ring-white"
          >
            Try again
          </Link>
        )}
        {job!.status === "print_failed" && (
          <div className="text-center text-sm text-zinc-500">
            Need help? Please speak to the shop while we check your refund.
          </div>
        )}

        {!isTerminal && !isOffline && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-center gap-1.5 text-xs text-zinc-400 pb-2"
          >
            <RefreshCw className="w-3 h-3 animate-spin" />
            Auto-refreshing every 4 seconds
          </div>
        )}
      </main>
    </>
  );
}

function Row({
  label,
  value,
  bold,
}: {
  label: string;
  value: string;
  bold?: boolean;
}) {
  return (
    <div className="flex items-center justify-between px-4 py-3.5 gap-4 border-b border-zinc-100 dark:border-zinc-800 last:border-0">
      <span className="text-sm text-zinc-500 flex-shrink-0">{label}</span>
      <span
        className={`text-sm text-right ${
          bold
            ? "font-semibold text-zinc-900 dark:text-zinc-50"
            : "text-zinc-700 dark:text-zinc-300"
        }`}
      >
        {value}
      </span>
    </div>
  );
}
