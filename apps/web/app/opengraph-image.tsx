import { ImageResponse } from "next/og";

export const runtime = "nodejs";
export const alt = "HIMMER — From your phone. To the page.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OgImage() {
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

        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div style={{ fontSize: 70, fontWeight: 700, letterSpacing: "-2px", lineHeight: 1.05 }}>
            From your phone. To the page.
          </div>
          <div style={{ fontSize: 30, color: "#CFE3D5" }}>
            Scan the shop QR, upload your file, see the exact price and pay by UPI.
          </div>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderTop: "1px solid rgba(255,255,255,0.18)",
            paddingTop: 24,
            fontSize: 24,
            color: "#A3C4A8",
          }}
        >
          <span>No app download · Pay with UPI</span>
          <span style={{ color: "#00CE68", fontWeight: 700 }}>www.himmer.in</span>
        </div>
      </div>
    ),
    size
  );
}
