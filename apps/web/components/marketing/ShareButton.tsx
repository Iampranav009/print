"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Share2 } from "lucide-react";

export interface ShareButtonProps {
  title: string;
  text: string;
  url: string;
  files?: File[];
  label?: string;
  copiedLabel?: string;
  className?: string;
  variant?: "primary" | "secondary";
}

export function ShareButton({
  title,
  text,
  url,
  files,
  label = "Share shop link",
  copiedLabel = "Link copied",
  className = "",
  variant = "secondary",
}: ShareButtonProps) {
  const [copied, setCopied] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  function announceCopied() {
    setCopied(true);
    setStatusMessage(copiedLabel);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setCopied(false);
      setStatusMessage("");
    }, 2500);
  }

  async function handleShare() {
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        const shareData: ShareData = { title, text, url };
        if (
          files &&
          files.length > 0 &&
          typeof navigator.canShare === "function" &&
          navigator.canShare({ files })
        ) {
          shareData.files = files;
        }
        await navigator.share(shareData);
        return;
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          return;
        }
      }
    }

    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        announceCopied();
        return;
      }
    } catch {
      // Fallback below
    }

    if (typeof document !== "undefined") {
      const textarea = document.createElement("textarea");
      textarea.value = url;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand("copy");
        announceCopied();
      } finally {
        document.body.removeChild(textarea);
      }
    }
  }

  const baseStyles =
    variant === "primary"
      ? "inline-flex items-center justify-center gap-2.5 min-h-[48px] px-6 py-3 rounded-full bg-[#052E1B] text-white font-semibold text-sm hover:bg-[#0a4a2c] transition-colors cursor-pointer"
      : "inline-flex items-center justify-center gap-2 min-h-[48px] px-5 py-3 rounded-full border border-[#c7d3c8] bg-white text-[#052E1B] font-semibold text-sm hover:border-[#052E1B] hover:bg-[#f1f6ef] transition-colors cursor-pointer";

  return (
    <div className="relative inline-flex items-center">
      <button
        type="button"
        onClick={() => void handleShare()}
        className={`${baseStyles} ${className}`.trim()}
      >
        {copied ? <Check size={16} aria-hidden="true" /> : <Share2 size={16} aria-hidden="true" />}
        <span>{copied ? copiedLabel : label}</span>
      </button>
      <span role="status" aria-live="polite" className="sr-only">
        {statusMessage}
      </span>
    </div>
  );
}
