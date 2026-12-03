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
    .select()
    .single();

  if (error) {
    console.error("[vendor/shop] PUT failed:", error);
    return Response.json({ error: "Failed to update shop details" }, { status: 500 });
  }
  return Response.json({ shop: data });
}
