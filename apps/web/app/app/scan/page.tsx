"use client";

import dynamic from "next/dynamic";
import React from "react";
import { QrCode } from "lucide-react";

const QRScanner = dynamic(
  () => import("@/components/QRScanner").then((m) => m.QRScanner),
  {
    ssr: false,
    loading: () => (
      <div className="flex flex-1 flex-col items-center justify-center bg-black text-white gap-3">
        <div className="w-14 h-14 rounded-[18px] bg-white/10 flex items-center justify-center animate-pulse">
          <QrCode className="w-7 h-7 text-white/80" aria-hidden />
        </div>
        <p className="text-[14px] text-white/75 font-medium">Starting camera scanner…</p>
      </div>
    ),
  },
);

export default function ScanPage() {
  return (
    <div className="w-full h-dvh min-h-dvh flex flex-col bg-black overflow-hidden">
      <QRScanner />
    </div>
  );
}
