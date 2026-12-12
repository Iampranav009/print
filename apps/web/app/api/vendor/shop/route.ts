// PUT /api/vendor/shop — update the vendor's shop: display name, location
// string, and printer coordinates. Only fields sent in the body are touched.

import { NextRequest } from "next/server";
import { createClient as createServerSupabase } from "@/lib/supabase/server";
import { getSupabase } from "@/lib/supabase";
import { safeParseJson } from "@/lib/upload-security";

interface Body {
  name?: string;
  location?: string;
  latitude?: number | null;
  longitude?: number | null;
  google_place_id?: string | null;
  contact_email?: string | null;
  contact_phone?: string | null;
}

export async function PUT(req: NextRequest) {
  const authed = await createServerSupabase();
  const { data: { user } } = await authed.auth.getUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const supabase = getSupabase();

  const { data: shop } = await supabase
    .from("shops")
    .select("id")
    .eq("owner_id", user.id)
    .maybeSingle();
  if (!shop) {
    return Response.json({ error: "No shop assigned to this account" }, { status: 404 });
  }

  const parsed = await safeParseJson<Body>(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const patch: Record<string, unknown> = {};
  if (body.name !== undefined) {
    if (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 160) {
      return Response.json({ error: "Invalid shop name" }, { status: 400 });
    }
    patch.name = body.name.trim();
  }
  if (body.location !== undefined) {
    patch.location = typeof body.location === "string" ? body.location.trim().slice(0, 300) || null : null;
  }
  if (body.latitude !== undefined) {
    if (body.latitude !== null && (typeof body.latitude !== "number" || !Number.isFinite(body.latitude) || body.latitude < -90 || body.latitude > 90)) {
      return Response.json({ error: "Invalid latitude" }, { status: 400 });
    }
    patch.latitude = body.latitude;
  }
  if (body.longitude !== undefined) {
    if (body.longitude !== null && (typeof body.longitude !== "number" || !Number.isFinite(body.longitude) || body.longitude < -180 || body.longitude > 180)) {
      return Response.json({ error: "Invalid longitude" }, { status: 400 });
    }
    patch.longitude = body.longitude;
  }
  if (body.google_place_id !== undefined) {
    patch.google_place_id = typeof body.google_place_id === "string" ? body.google_place_id.trim().slice(0, 200) || null : null;
  }
  if (body.contact_email !== undefined) {
    patch.contact_email = typeof body.contact_email === "string" ? body.contact_email.trim().slice(0, 254) || null : null;
  }
  if (body.contact_phone !== undefined) {
    patch.contact_phone = typeof body.contact_phone === "string" ? body.contact_phone.trim().slice(0, 32) || null : null;
  }

  if (Object.keys(patch).length === 0) {
    return Response.json({ error: "No fields to update" }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("shops")
    .update(patch)
    .eq("id", shop.id)
    .select("id, name, location")
    .single();

  if (error) {
    console.error("[vendor/shop] PUT failed:", error);
    return Response.json({ error: "Failed to update shop details" }, { status: 500 });
  }
  return Response.json({ shop: data });
}

// POST /api/vendor/shop  { name, location? } — self-serve signup: create the
// signed-in vendor's shop. One shop per account; returns the existing one if
// it was already created (double submit, retry).
export async function POST(req: NextRequest) {
  const authed = await createServerSupabase();
  const { data: { user } } = await authed.auth.getUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = await safeParseJson<{ name?: string; location?: string }>(req);
  if (!parsed.ok) return parsed.response;
  const name = typeof parsed.data.name === "string" ? parsed.data.name.trim() : "";
  if (!name || name.length > 160) {
    return Response.json({ error: "Shop name is required (1-160 characters)" }, { status: 400 });
  }
  const location =
    typeof parsed.data.location === "string" ? parsed.data.location.trim().slice(0, 300) || null : null;

  const supabase = getSupabase();
  const findOwn = () =>
    supabase.from("shops").select("id, name, location").eq("owner_id", user.id).maybeSingle();

  const { data: existing } = await findOwn();
  if (existing) return Response.json({ shop: existing });

  const { data: shop, error } = await supabase
    .from("shops")
    .insert({ name, location, owner_id: user.id, contact_email: user.email ?? null, status: "active" })
    .select("id, name, location")
    .single();
  if (error) {
    // 23505: a concurrent request created it first (unique owner_id index).
    if (error.code === "23505") {
      const { data: raced } = await findOwn();
      if (raced) return Response.json({ shop: raced });
    }
    console.error("[vendor/shop] POST failed:", error);
    return Response.json({ error: "Could not create your shop" }, { status: 500 });
  }

  // Seed default pricing so the shop is usable right away (same as admin create).
  await supabase.from("pricing").insert({ shop_id: shop.id });

  return Response.json({ shop }, { status: 201 });
}
