import { ImageResponse } from "next/og";
import { formatPaiseToInr, getPublicShop, type PublicShopData } from "@/lib/public-shop";

export const runtime = "nodejs";
export const revalidate = 60;
export const alt = "Print from your phone at a HIMMER shop";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const SHOP_OG_CACHE_CONTROL = "public, max-age=60, s-maxage=60, stale-while-revalidate=300";
const FALLBACK_OG_CACHE_CONTROL = "public, max-age=60, must-revalidate";

export async function generateStaticParams() {
  return [];
}

function fallbackImage() {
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
          <div style={{ fontSize: 68, fontWeight: 700, letterSpacing: "-2px", lineHeight: 1.05 }}>
            From your phone. To the page.
          </div>
          <div style={{ fontSize: 32, color: "#CFE3D5" }}>
            Scan. Upload. Pay. Print.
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
          <span>No app download · Pay by UPI</span>
          <span style={{ color: "#00CE68", fontWeight: 700 }}>himmer.in</span>
        </div>
      </div>
    ),
    {
      ...size,
      headers: { "Cache-Control": FALLBACK_OG_CACHE_CONTROL },
    }
  );
}

export default async function ShopOgImage({
  params,
}: {
  params: Promise<{ shopId: string }>;
}) {
  let shop: PublicShopData | null = null;
  try {
    const { shopId } = await params;
    shop = await getPublicShop(shopId);
  } catch {
    shop = null;
  }

  if (!shop) {
    return fallbackImage();
  }

  const shopName = shop.name.length > 36 ? `${shop.name.slice(0, 33)}...` : shop.name;
  const nameSize = shopName.length > 24 ? 54 : 66;
  const priceLabel = shop.pricing
    ? `B&W ${formatPaiseToInr(shop.pricing.bwPagePaise)}/pg${
        shop.printer.colorEnabled
          ? ` · Colour ${formatPaiseToInr(shop.pricing.colorPagePaise)}/pg`
          : ""
      }`
    : "Exact price before payment";

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "54px 64px",
          background: "linear-gradient(145deg, #052E1B 0%, #0a4a2c 100%)",
          color: "#ffffff",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: 12,
                background: "#00CE68",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#052E1B",
                fontSize: 26,
                fontWeight: 700,
              }}
            >
              H
            </div>
            <span style={{ fontSize: 28, fontWeight: 700, letterSpacing: "-0.5px" }}>HIMMER</span>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding: "10px 20px",
              borderRadius: 999,
              background: "rgba(255,255,255,0.12)",
              border: "1px solid rgba(255,255,255,0.22)",
              fontSize: 20,
              fontWeight: 600,
              color: "#E6FAF1",
            }}
          >
            <span>{shop.printer.online ? "Printer ready" : "Print point"}</span>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div
            style={{
              fontSize: 22,
              fontWeight: 700,
              letterSpacing: "2px",
              color: "#00CE68",
            }}
          >
            PRINT FROM YOUR PHONE
          </div>
          <div
            style={{
              fontSize: nameSize,
              fontWeight: 700,
              letterSpacing: "-1.5px",
              lineHeight: 1.08,
              color: "#ffffff",
            }}
          >
            {shopName}
          </div>
          {shop.location && (
            <div style={{ fontSize: 28, color: "#CFE3D5" }}>
              {shop.location.length > 52 ? `${shop.location.slice(0, 49)}...` : shop.location}
            </div>
          )}
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderTop: "1px solid rgba(255,255,255,0.18)",
            paddingTop: 24,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <div
              style={{
                padding: "10px 22px",
                borderRadius: 999,
                background: "#00CE68",
                color: "#052E1B",
                fontSize: 22,
                fontWeight: 700,
              }}
            >
              {priceLabel}
            </div>
            <span style={{ fontSize: 24, color: "#E6FAF1" }}>Scan. Upload. Pay. Print.</span>
          </div>

          <span style={{ fontSize: 22, color: "#A3C4A8", fontWeight: 600 }}>himmer.in</span>
        </div>
      </div>
    ),
    {
      ...size,
      headers: { "Cache-Control": SHOP_OG_CACHE_CONTROL },
    }
  );
}
