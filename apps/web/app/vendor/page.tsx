"use client";

import { useState, useCallback, useRef } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Download, ExternalLink, AlertCircle, Printer, RefreshCw } from "lucide-react";
import { StatTile } from "@/components/vendor/StatTile";
import { StatusPill } from "@/components/StatusPill";
import type { JobStatus } from "@/components/StatusPill";
import { JobErrorLog } from "@/components/vendor/JobErrorLog";
import { VendorPrintQueue } from "@/components/vendor/VendorPrintQueue";
import { usePolling } from "@/components/vendor/usePolling";

type SummaryStats = {
  total_prints: number;
  total_revenue_paise: number;
  color_prints: number;
  bw_prints: number;
  color_revenue_paise: number;
  bw_revenue_paise: number;
  total_jobs: number;
  online_revenue_paise: number;
  cash_revenue_paise: number;
  failed_jobs: number;
  refunded_jobs: number;
};

type AnalyticsResponse = {
  period: "day" | "week" | "month" | "all";
  since: string;
  summary: SummaryStats;
  lifetime: SummaryStats;
  series: Array<{
    bucket: string;
    prints: number;
    revenue_paise: number;
    color_prints: number;
    bw_prints: number;
  }>;
  recent: Array<{
    id: string;
    created_at: string;
    status: string;
    price_paise: number;
    pages: number;
    copies: number;
    color: boolean;
    paper: string;
    file_name: string;
    payment_method: "online" | "cash";
    failure_reason: string | null;
  }>;
};

type VendorMeResponse = {
  onboarded: boolean;
  hasShop: boolean;
  user: { id: string; email: string | null; name: string | null; avatar_url: string | null };
  profile: { user_id: string; full_name: string; phone: string; address: string | null; created_at: string; updated_at: string } | null;
  shop: { id: string; name: string; location: string | null; latitude: number | null; longitude: number | null; google_place_id: string | null; contact_email: string | null; contact_phone: string | null; status: string; virtual_mode: boolean } | null;
  bank: { shop_id: string; account_holder_name: string | null; account_number: string | null; ifsc_code: string | null; bank_name: string | null; branch: string | null; upi_id: string | null; verified: boolean; created_at: string; updated_at: string } | null;
};

function formatPaise(paise: number): string {
  return `\u20b9${(paise / 100).toFixed(2)}`;
}

export default function VendorOverviewPage() {
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [vendorData, setVendorData] = useState<VendorMeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [liveJobs, setLiveJobs] = useState(0);
  const [releasingJobId, setReleasingJobId] = useState<string | null>(null);
  const [releaseError, setReleaseError] = useState<string | null>(null);
  const [refreshingKiosk, setRefreshingKiosk] = useState(false);
  const [kioskRefreshMessage, setKioskRefreshMessage] = useState("");
  const qrRef = useRef<SVGSVGElement>(null);

  const handleReleaseJob = async (jobId: string) => {
    setReleasingJobId(jobId);
    setReleaseError(null);
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/release`, { method: "POST" });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setReleaseError(json.error || "Could not release this job. Please refresh and try again.");
        return;
      }
      await fetchData();
    } catch {
      setReleaseError("Network error while releasing job. Please try again.");
    } finally {
      setReleasingJobId(null);
    }
  };

  const fetchData = useCallback(async (signal?: AbortSignal) => {
    try {
      const [analyticsRes, meRes] = await Promise.all([
        fetch("/api/vendor/analytics?period=day", { cache: "no-store", signal }),
        fetch("/api/vendor/me", { cache: "no-store", signal }),
      ]);
      if (!analyticsRes.ok || !meRes.ok) throw new Error("load failed");
      setAnalytics(await analyticsRes.json());
      setVendorData(await meRes.json());
      setLoadError("");
    } catch {
      if (signal?.aborted) return;
      setLoadError("Could not load your dashboard. Showing the last data we have.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  usePolling(fetchData, 30_000);

  const shopId = vendorData?.shop?.id ?? "";

  const refreshKiosk = async () => {
    setRefreshingKiosk(true);
    setKioskRefreshMessage("");
    try {
      const response = await fetch("/api/vendor/kiosk/refresh", {
        method: "POST",
        cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not refresh kiosk.");
      setKioskRefreshMessage("Kiosk refreshed. It is ready for the next job.");
    } catch (error) {
      setKioskRefreshMessage(error instanceof Error ? error.message : "Could not refresh kiosk.");
    } finally {
      setRefreshingKiosk(false);
    }
  };

  const downloadQR = () => {
    const svg = qrRef.current;
    if (!svg) return;

    // A4 at 96 dpi → 794 × 1123 px
    const W = 794;
    const H = 1123;
    const MARGIN = 48;

    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const drawPoster = (qrDataUrl: string) => {
      // Background
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, W, H);

      // Top accent bar
      ctx.fillStyle = "#4F46E5"; // indigo-600
      ctx.fillRect(0, 0, W, 8);

      // ── HEADER: "HIMMER" ──────────────────────────
      const headerY = 60;
      ctx.fillStyle = "#4F46E5";
      ctx.font = "bold 52px 'Segoe UI', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("HIMMER", W / 2, headerY);

      // Sub-tagline
      ctx.fillStyle = "#6B7280";
      ctx.font = "20px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText("Your neighbourhood digital print service", W / 2, headerY + 34);

      // Divider
      ctx.strokeStyle = "#E5E7EB";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(MARGIN, headerY + 56);
      ctx.lineTo(W - MARGIN, headerY + 56);
      ctx.stroke();

      // ── "Scan QR Code" heading ─────────────────────────
      const scanY = headerY + 110;
      ctx.fillStyle = "#111827";
      ctx.font = "bold 36px 'Segoe UI', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Scan QR Code", W / 2, scanY);

      ctx.fillStyle = "#6B7280";
      ctx.font = "18px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText("to print from your phone — no app needed", W / 2, scanY + 32);

      // ── QR Code ───────────────────────────────────────
      const qrSize = 340;
      const qrX = (W - qrSize) / 2;
      const qrY = scanY + 64;

      // Card shadow / border
      ctx.fillStyle = "#F9FAFB";
      ctx.strokeStyle = "#E5E7EB";
      ctx.lineWidth = 2;
      const pad = 20;
      roundRect(ctx, qrX - pad, qrY - pad, qrSize + pad * 2, qrSize + pad * 2, 20);
      ctx.fill();
      ctx.stroke();

      const qrImg = new Image();
      qrImg.onload = () => {
        ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);

        // ── URL under QR ──
        ctx.fillStyle = "#9CA3AF";
        ctx.font = "14px 'Segoe UI', system-ui, sans-serif";
        ctx.textAlign = "center";
        const urlY = qrY + qrSize + pad + 28;
        ctx.fillText(qrUrl, W / 2, urlY);

        // ── Divider ──
        const divY = urlY + 28;
        ctx.strokeStyle = "#E5E7EB";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(MARGIN, divY);
        ctx.lineTo(W - MARGIN, divY);
        ctx.stroke();

        // ── "How it works" ──
        const howY = divY + 40;
        ctx.fillStyle = "#374151";
        ctx.font = "bold 22px 'Segoe UI', system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("How it works", W / 2, howY);

        // ── 4-step flow ──
        const steps = [
          { num: "1", title: "Scan", sub: "Scan this QR code" },
          { num: "2", title: "Upload", sub: "Upload your document" },
          { num: "3", title: "Pay", sub: "Pay via UPI (GPay / PhonePe)" },
          { num: "4", title: "Collect", sub: "Walk up & collect your print" },
        ];

        const stepAreaY = howY + 28;
        const colW = (W - MARGIN * 2) / 4;

        steps.forEach((step, i) => {
          const cx = MARGIN + colW * i + colW / 2;
          const cy = stepAreaY + 36;

          // Circle
          ctx.fillStyle = "#4F46E5";
          ctx.beginPath();
          ctx.arc(cx, cy, 26, 0, Math.PI * 2);
          ctx.fill();

          // Number
          ctx.fillStyle = "#ffffff";
          ctx.font = "bold 20px 'Segoe UI', system-ui, sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(step.num, cx, cy + 7);

          // Arrow between steps
          if (i < 3) {
            ctx.fillStyle = "#D1D5DB";
            ctx.font = "18px 'Segoe UI', system-ui, sans-serif";
            ctx.fillText("→", cx + colW / 2, cy + 7);
          }

          // Step title
          ctx.fillStyle = "#111827";
          ctx.font = "bold 16px 'Segoe UI', system-ui, sans-serif";
          ctx.fillText(step.title, cx, cy + 54);

          // Step sub
          ctx.fillStyle = "#6B7280";
          ctx.font = "13px 'Segoe UI', system-ui, sans-serif";
          // word-wrap manually
          const words = step.sub.split(" ");
          let line = "";
          let lineY = cy + 74;
          words.forEach((word) => {
            const test = line ? `${line} ${word}` : word;
            if (ctx.measureText(test).width > colW - 12) {
              ctx.fillText(line, cx, lineY);
              line = word;
              lineY += 18;
            } else {
              line = test;
            }
          });
          if (line) ctx.fillText(line, cx, lineY);
        });

        // ── Bottom footer ──
        ctx.fillStyle = "#9CA3AF";
        ctx.font = "13px 'Segoe UI', system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("Powered by HIMMER · himmer.in", W / 2, H - 28);

        // Bottom accent bar
        ctx.fillStyle = "#4F46E5";
        ctx.fillRect(0, H - 8, W, 8);

        // Download
        const a = document.createElement("a");
        a.href = canvas.toDataURL("image/png");
        a.download = `himmer-qr-${vendorData?.shop?.id ?? "shop"}-A4.png`;
        a.click();
      };
      qrImg.src = qrDataUrl;
    };

    // Render QR SVG → data URL first
    const serializer = new XMLSerializer();
    const svgStr = serializer.serializeToString(svg);
    const qrCanvas = document.createElement("canvas");
    qrCanvas.width = 340;
    qrCanvas.height = 340;
    const qrCtx = qrCanvas.getContext("2d");
    if (!qrCtx) return;
    const qrImg2 = new Image();
    qrImg2.onload = () => {
      qrCtx.fillStyle = "#ffffff";
      qrCtx.fillRect(0, 0, 340, 340);
      qrCtx.drawImage(qrImg2, 0, 0, 340, 340);
      drawPoster(qrCanvas.toDataURL("image/png"));
    };
    qrImg2.src = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svgStr)))}`;
  };

  /** Helper to draw a rounded rectangle path */
  function roundRect(
    ctx: CanvasRenderingContext2D,
    x: number, y: number, w: number, h: number, r: number
  ) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const qrUrl = shopId ? `${origin}/s/${shopId}` : "";

  const summary = analytics?.summary;
  const lifetime = analytics?.lifetime;
  const recent = analytics?.recent ?? [];

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="bg-white rounded-2xl shadow-sm border border-zinc-100 p-5 h-28" />
          ))}
        </div>
        <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 h-64" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 h-64" />
          <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 h-64" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {loadError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">
          <span>{loadError}</span>
          <button type="button" onClick={() => void fetchData()} className="rounded-lg border border-red-200 bg-white px-3 py-1 text-xs font-semibold text-red-700 hover:bg-red-100">Retry</button>
        </div>
      )}
      {/* Stat tiles */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatTile
          label="Prints today"
          value={(summary?.total_prints ?? 0).toString()}
        />
        <StatTile
          label="Revenue today"
          value={formatPaise(summary?.total_revenue_paise ?? 0)}
        />

        {/* Colour vs B&W — emerald for colour, zinc for B&W */}
        <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 p-5 flex flex-col gap-2">
          <p className="text-sm font-medium text-zinc-500 leading-none">Colour vs B&amp;W</p>
          <div className="flex items-end gap-2 mt-1">
            <span className="text-2xl font-bold tabular-nums text-emerald-600">
              {summary?.color_prints ?? 0}
            </span>
            <span className="text-lg font-semibold text-zinc-300 mb-0.5">/</span>
            <span className="text-2xl font-bold tabular-nums text-zinc-400">
              {summary?.bw_prints ?? 0}
            </span>
          </div>
          <div className="flex gap-0.5 h-1.5 rounded-full overflow-hidden bg-zinc-100">
            {(summary?.total_prints ?? 0) > 0 && (
              <>
                <div
                  className="bg-emerald-500 h-full transition-all"
                  style={{ width: `${((summary?.color_prints ?? 0) / (summary?.total_prints ?? 1)) * 100}%` }}
                  aria-label={`${summary?.color_prints} colour prints`}
                />
                <div
                  className="bg-zinc-400 h-full"
                  style={{ width: `${((summary?.bw_prints ?? 0) / (summary?.total_prints ?? 1)) * 100}%` }}
                  aria-label={`${summary?.bw_prints} B&W prints`}
                />
              </>
            )}
          </div>
        </div>

        <StatTile
          label="Live jobs"
          value={liveJobs.toString()}
          subline="in the print queue"
        />
      </div>

      {/* Lifetime stats strip */}
      {lifetime && (
        <div className="bg-indigo-50 border border-indigo-100 rounded-2xl px-5 py-4">
          <p className="text-xs font-semibold text-indigo-500 uppercase tracking-wide mb-3">All-time lifetime</p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div>
              <p className="text-xs text-indigo-400">Total revenue</p>
              <p className="text-xl font-bold text-indigo-900 tabular-nums">{formatPaise(lifetime.total_revenue_paise)}</p>
            </div>
            <div>
              <p className="text-xs text-indigo-400">Total prints</p>
              <p className="text-xl font-bold text-indigo-900 tabular-nums">{lifetime.total_prints.toLocaleString("en-IN")}</p>
            </div>
            <div>
              <p className="text-xs text-indigo-400">Jobs completed</p>
              <p className="text-xl font-bold text-indigo-900 tabular-nums">{lifetime.total_jobs.toLocaleString("en-IN")}</p>
            </div>
            <div>
              <p className="text-xs text-indigo-400">Online / Cash</p>
              <p className="text-xl font-bold text-indigo-900 tabular-nums">
                {formatPaise(lifetime.online_revenue_paise)}{" "}
                <span className="text-sm font-normal text-indigo-400">/ {formatPaise(lifetime.cash_revenue_paise)}</span>
              </p>
            </div>
          </div>
        </div>
      )}

      {shopId && <VendorPrintQueue onCount={setLiveJobs} />}

      {/* Recent jobs */}
      <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 overflow-hidden">
        <div className="px-6 py-4 border-b border-zinc-100 flex items-center justify-between gap-4">
          <h2 className="text-lg font-semibold text-zinc-900">Recent jobs</h2>
          {releaseError && (
            <p role="alert" className="text-xs font-medium text-red-600">
              {releaseError}
            </p>
          )}
        </div>
        {recent.length === 0 ? (
          <div className="flex flex-col items-center gap-4 py-14 px-6 text-center">
            <div className="w-14 h-14 rounded-full bg-zinc-100 flex items-center justify-center">
              <Printer className="w-6 h-6 text-zinc-400" />
            </div>
            <div>
              <p className="text-sm font-medium text-zinc-600">No prints yet</p>
              <p className="text-xs text-zinc-400 mt-1">Share your QR code to get started</p>
            </div>
            {qrUrl && (
              <a
                href={`/kiosk/${shopId}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 text-sm font-medium text-indigo-600 hover:text-indigo-700 border border-indigo-200 hover:border-indigo-300 px-3 py-1.5 rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
                aria-label="Open kiosk QR view in new tab"
              >
                <ExternalLink className="w-4 h-4" />
                View QR
              </a>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left border-b border-zinc-100">
                  <th className="px-6 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">File</th>
                  <th className="px-4 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Pages</th>
                  <th className="px-4 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Type</th>
                  <th className="px-4 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Amount</th>
                  <th className="px-4 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Payment</th>
                  <th className="px-4 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Status</th>
                  <th className="px-4 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Action</th>
                  <th className="px-4 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Error log</th>
                  <th className="px-6 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Time</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((job) => (
                  <tr key={job.id} className="border-b border-zinc-100 hover:bg-zinc-50 transition-colors">
                    <td className="px-6 py-3">
                      <span className="truncate block max-w-[200px] text-zinc-900 font-medium" title={job.file_name}>
                        {job.file_name}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-zinc-600 tabular-nums">
                      {job.pages}&times;{job.copies}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                        job.color ? "bg-indigo-100 text-indigo-700" : "bg-zinc-100 text-zinc-600"
                      }`}>
                        {job.color ? "Colour" : "B&W"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-zinc-900 tabular-nums">{formatPaise(job.price_paise)}</td>
                    <td className="px-4 py-3"><span className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-semibold ${job.payment_method === "cash" ? "bg-emerald-100 text-emerald-700" : "bg-blue-100 text-blue-700"}`}>{job.payment_method === "cash" ? "Cash" : "Online"}</span></td>
                    <td className="px-4 py-3"><StatusPill status={job.status as JobStatus} /></td>
                    <td className="px-4 py-3">
                      {job.status === "awaiting_release" && (
                        <button
                          onClick={() => handleReleaseJob(job.id)}
                          disabled={releasingJobId === job.id}
                          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-50"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>{releasingJobId === job.id ? "Releasing..." : "Release"}</span>
                        </button>
                      )}
                    </td>
                    <td className="px-4 py-3"><JobErrorLog reason={job.failure_reason} /></td>
                    <td className="px-6 py-3 text-zinc-400 text-xs">
                      {new Date(job.created_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Bottom row */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* QR Code card */}
        <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 p-6 flex flex-col gap-4">
          <h2 className="text-lg font-semibold text-zinc-900">Your QR code</h2>
          {qrUrl ? (
            <>
              <div className="flex justify-center p-4 bg-zinc-50 rounded-xl">
                <QRCodeSVG
                  ref={qrRef as React.Ref<SVGSVGElement>}
                  value={qrUrl}
                  size={200}
                  level="M"
                  aria-label={`QR code for ${qrUrl}`}
                />
              </div>
              <p className="text-xs text-zinc-400 text-center truncate">{qrUrl}</p>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={downloadQR}
                  className="flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
                  aria-label="Download printable A4 QR poster as PNG"
                >
                  <Download className="w-4 h-4" />
                  Download A4 Poster
                </button>
                <a
                  href={`/kiosk/${shopId}`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-2 px-4 py-2 rounded-xl border border-zinc-200 hover:border-indigo-300 text-sm font-medium text-zinc-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
                  aria-label="Open kiosk view in new tab"
                >
                  <ExternalLink className="w-4 h-4" />
                  Open kiosk view
                </a>
                <button
                  type="button"
                  onClick={refreshKiosk}
                  disabled={refreshingKiosk}
                  className="flex items-center gap-2 px-4 py-2 rounded-xl border border-zinc-200 hover:border-emerald-300 text-sm font-medium text-zinc-700 transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                >
                  <RefreshCw className={`w-4 h-4 ${refreshingKiosk ? "animate-spin" : ""}`} aria-hidden="true" />
                  {refreshingKiosk ? "Refreshing…" : "Refresh kiosk"}
                </button>
              </div>
              {kioskRefreshMessage && <p role="status" className="text-xs text-zinc-600">{kioskRefreshMessage}</p>}
            </>
          ) : (
            <p className="text-sm text-zinc-400">Shop not set up yet.</p>
          )}
        </div>

        {/* Bank status card */}
        <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 p-6 flex flex-col gap-4">
          <h2 className="text-lg font-semibold text-zinc-900">Bank status</h2>
          {vendorData?.bank ? (
            <>
              <div className="flex items-center gap-2">
                {vendorData.bank.verified ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-100 text-emerald-700 text-sm font-semibold">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" aria-hidden="true" />
                    Verified
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-100 text-amber-700 text-sm font-semibold">
                    <span className="w-2 h-2 rounded-full bg-amber-500" aria-hidden="true" />
                    Pending verification
                  </span>
                )}
              </div>
              <p className="text-sm text-zinc-500">
                {vendorData.bank.bank_name ? `${vendorData.bank.bank_name} · ` : ""}
                {vendorData.bank.account_number ? `Account ending ${vendorData.bank.account_number.slice(-4)}` : `UPI: ${vendorData.bank.upi_id ?? "Not added"}`}
              </p>
              {!vendorData.bank.verified && (
                <p className="text-xs text-amber-700 bg-amber-50 rounded-xl px-3 py-2">
                  Our team will verify your details within 24 hours before enabling payouts.
                </p>
              )}
            </>
          ) : (
            <>
              <div className="flex items-start gap-2 p-3 bg-amber-50 rounded-xl">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <p className="text-sm text-amber-800">
                  Add payout details to receive payouts.
                </p>
              </div>
              <a
                href="/vendor/bank"
                className="inline-flex w-fit items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
              >
                Add payout details
              </a>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
