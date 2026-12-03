import { ImageResponse } from "next/og";

export const runtime = "nodejs";
export const alt = "HIMMER for Print Shops — Turn your PC and printer into a self-serve print point";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function ForVendorsOgImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "56px 64px",
          background: "linear-gradient(145deg, #052E1B 0%, #0a4a2c 100%)",
          color: "#ffffff",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <div
              style={{
                width: 48,
                height: 48,
                borderRadius: 14,
                background: "#00CE68",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#052E1B",
                fontSize: 28,
                fontWeight: 700,
              }}
            >
              H
            </div>
            <div style={{ fontSize: 30, fontWeight: 700, letterSpacing: "-0.5px" }}>HIMMER</div>
          </div>
          <div
            style={{
              padding: "10px 22px",
              borderRadius: 999,
              background: "rgba(255,255,255,0.12)",
              border: "1px solid rgba(255,255,255,0.22)",
              color: "#E6FAF1",
              fontSize: 20,
              fontWeight: 600,
            }}
          >
            FOR PRINT SHOPS
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div style={{ fontSize: 66, fontWeight: 700, letterSpacing: "-2px", lineHeight: 1.06 }}>
            Your counter. Your printer. Always open.
          </div>
          <div style={{ fontSize: 28, color: "#CFE3D5" }}>
            Customers upload and pay by UPI from their phone. No new hardware. 7-day free trial.
          </div>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderTop: "1px solid rgba(255,255,255,0.18)",
            paddingTop: 24,
            fontSize: 23,
            color: "#A3C4A8",
          }}
        >
          <span>₹0 to join · Windows &amp; Raspberry Pi</span>
          <span style={{ color: "#00CE68", fontWeight: 700 }}>himmer.in/for-vendors</span>
        </div>
      </div>
    ),
    size
  );
}
