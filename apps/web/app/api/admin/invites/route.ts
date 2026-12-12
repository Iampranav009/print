// Admin: list and create vendor invite tokens.
//
// POST accepts two shapes:
//   { shop_id, email? }              — invite for an existing unclaimed shop
//   { new_shop: { name, location? }, email? } — create a fresh shop AND
//                                                the invite in one call
//
// The response includes the full claim URL so the admin can copy and send
// it to the vendor over email / WhatsApp / whatever.

import { NextRequest } from "next/server";
import { randomBytes, createHash } from "crypto";
import { getSupabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/admin";
import { isValidUuid, safeParseJson } from "@/lib/upload-security";

function generateToken(): { raw: string; hash: string } {
  const raw = randomBytes(24).toString("base64url");
  return { raw, hash: createHash("sha256").update(raw).digest("hex") };
}

export async function GET(req: NextRequest) {
  const gate = await requireAdmin();
  if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });

  const supabase = getSupabase();
  const shopIdFilter = req.nextUrl.searchParams.get("shopId");
  if (shopIdFilter && !isValidUuid(shopIdFilter)) {
    return Response.json({ error: "Invalid shopId" }, { status: 400 });
  }

  let query = supabase
    .from("vendor_invites")
    .select("token, shop_id, email, claimed_by, claimed_at, expires_at, created_at")
    .order("created_at", { ascending: false });

  if (shopIdFilter) query = query.eq("shop_id", shopIdFilter);

  const { data, error } = await query;
  if (error) {
    console.error("[admin/invites] GET failed:", error);
    return Response.json({ error: "Failed to load invites" }, { status: 500 });
  }
  return Response.json({ invites: data ?? [] });
}

interface CreateBody {
  shop_id?: string;
  new_shop?: {
    name: string;
    location?: string;
  };
  email?: string;
}

export async function POST(req: NextRequest) {
  const gate = await requireAdmin();
  if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });

  const parsed = await safeParseJson<CreateBody>(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  if (body.shop_id !== undefined && !isValidUuid(body.shop_id)) {
    return Response.json({ error: "Invalid shop_id" }, { status: 400 });
  }

  if (!body.shop_id && (!body.new_shop?.name || typeof body.new_shop.name !== "string" || !body.new_shop.name.trim())) {
    return Response.json(
      { error: "Either shop_id or new_shop.name is required" },
      { status: 400 }
    );
  }
  const loc = body.new_shop?.location;
  if ((body.new_shop?.name?.length ?? 0) > 160 || (loc !== undefined && loc !== null && (typeof loc !== "string" || loc.length > 300))) {
    return Response.json({ error: "new_shop name (max 160) and location (max 300) must be text" }, { status: 400 });
  }
  if (body.email !== undefined && body.email !== null && (typeof body.email !== "string" || body.email.length > 254)) {
    return Response.json({ error: "email must be text" }, { status: 400 });
  }

  const supabase = getSupabase();
  let shopId: string;

  if (body.shop_id) {
    // ── Use an existing unclaimed shop ─────────────────────────────────
    const { data: shop } = await supabase
      .from("shops")
      .select("id, owner_id")
      .eq("id", body.shop_id)
      .maybeSingle();
    if (!shop) return Response.json({ error: "Shop not found" }, { status: 404 });
    if (shop.owner_id) {
      return Response.json({ error: "Shop already has an owner" }, { status: 409 });
    }
    shopId = shop.id;
  } else {
    // ── Create a fresh shop first, then invite the vendor to claim it ──
    const name = body.new_shop!.name.trim();
    const location = body.new_shop!.location?.trim() || null;

    const { data: created, error: shopErr } = await supabase
      .from("shops")
      .insert({
        name,
        location,
        status: "active",
        virtual_mode: false,
      })
      .select("id")
      .single();

    if (shopErr || !created) {
      console.error("[admin/invites] shop create failed:", shopErr);
      return Response.json(
        { error: "Could not create shop" },
        { status: 500 }
      );
    }
    shopId = created.id;

    // Seed a default pricing row so the shop is immediately usable once
    // the vendor claims it. If it exists (shouldn't), just ignore.
    await supabase.from("pricing").insert({ shop_id: shopId }).select();
  }

  const { raw: rawToken, hash: tokenHash } = generateToken();
  const { data: invite, error } = await supabase
    .from("vendor_invites")
    .insert({
      token: tokenHash,
      shop_id: shopId,
      email: typeof body.email === "string" ? body.email.trim().toLowerCase() || null : null,
    })
    .select()
    .single();
  if (error) {
    console.error("[admin/invites] insert failed:", error);
    return Response.json({ error: "Failed to create invite" }, { status: 500 });
  }

  const origin = req.nextUrl.origin;
  const claimUrl = `${origin}/vendor/claim?token=${encodeURIComponent(rawToken)}`;

  // rawToken is returned once here and never stored; DB holds only the hash.
  return Response.json({ invite, claimUrl, shop_id: shopId });
}
