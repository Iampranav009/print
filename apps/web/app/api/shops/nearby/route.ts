import { getSupabase } from "@/lib/supabase";
import { NextRequest } from "next/server";

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const rawLat = searchParams.get("lat");
  const rawLng = searchParams.get("lng");
  const rawRadius = searchParams.get("radius");

  const userLat = rawLat !== null && rawLat !== "" ? Number(rawLat) : NaN;
  const userLng = rawLng !== null && rawLng !== "" ? Number(rawLng) : NaN;
  const radiusKm = rawRadius !== null && rawRadius !== "" ? Number(rawRadius) : 50;

  if (
    (rawLat !== null && rawLat !== "" && (!Number.isFinite(userLat) || userLat < -90 || userLat > 90)) ||
    (rawLng !== null && rawLng !== "" && (!Number.isFinite(userLng) || userLng < -180 || userLng > 180)) ||
    !Number.isFinite(radiusKm) ||
    radiusKm < 0.1 ||
    radiusKm > 500
  ) {
    return Response.json({ error: "Invalid coordinates or radius" }, { status: 400 });
  }

  const supabase = getSupabase();

  const { data: shops, error } = await supabase
    .from("shops")
    .select("id, name, location, latitude, longitude, contact_phone, status, virtual_mode")
    .eq("status", "active")
    .not("latitude", "is", null)
    .not("longitude", "is", null);

  if (error) {
    return Response.json({ error: "Failed to load shops" }, { status: 500 });
  }

  const hasUserLocation = !isNaN(userLat) && !isNaN(userLng);

  let results = (shops ?? []).map((shop) => {
    const distance =
      hasUserLocation && shop.latitude != null && shop.longitude != null
        ? haversineKm(userLat, userLng, shop.latitude, shop.longitude)
        : null;
    return { ...shop, distance_km: distance };
  });

  if (hasUserLocation) {
    results = results
      .filter((s) => s.distance_km === null || s.distance_km <= radiusKm)
      .sort((a, b) => (a.distance_km ?? Infinity) - (b.distance_km ?? Infinity));
  }

  return Response.json(
    { shops: results },
    {
      headers: {
        "Cache-Control": "public, s-maxage=30, stale-while-revalidate=120",
      },
    }
  );
}
