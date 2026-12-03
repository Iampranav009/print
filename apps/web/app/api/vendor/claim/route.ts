// POST /api/vendor/claim  { token }  — bind the signed-in user to the shop
// referenced by an unclaimed, unexpired invite token. Idempotent: if the
// user is already the shop's owner, returns success.

import { NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { createClient as createServerSupabase } from "@/lib/supabase/server";
import { getSupabase } from "@/lib/supabase";
import { safeParseJson } from "@/lib/upload-security";

interface Body {
  token: string;
}

export async function POST(req: NextRequest) {
  const authed = await createServerSupabase();
  const { data: { user } } = await authed.auth.getUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = await safeParseJson<Body>(req);
  if (!parsed.ok) return parsed.response;
  const token = typeof parsed.data.token === "string" ? parsed.data.token.trim() : "";
  if (!token || token.length > 256) {
    return Response.json({ error: "Missing token" }, { status: 400 });
  }

  const supabase = getSupabase();

  const tokenHash = createHash("sha256").update(token.trim()).digest("hex");
  const { data: invite } = await supabase
    .from("vendor_invites")
    .select("token, shop_id, claimed_by, expires_at, email")
    .eq("token", tokenHash)
    .maybeSingle();

  if (!invite) {
    return Response.json({ error: "Invite not found" }, { status: 404 });
  }
  if (new Date(invite.expires_at) < new Date()) {
    return Response.json({ error: "Invite has expired" }, { status: 410 });
  }
  if (invite.claimed_by && invite.claimed_by !== user.id) {
    return Response.json({ error: "Invite already claimed" }, { status: 409 });
  }
  if (invite.email && invite.email.toLowerCase() !== (user.email ?? "").toLowerCase()) {
    return Response.json(
      { error: `This invite is for ${invite.email}. Sign in with that Google account.` },
      { status: 403 }
    );
  }

  // Reject if this user already owns a different shop.
  const { data: existing } = await supabase
    .from("shops")
    .select("id")
    .eq("owner_id", user.id)
    .neq("id", invite.shop_id)
    .maybeSingle();
  if (existing) {
    return Response.json(
      { error: "This account already owns another shop" },
      { status: 409 }
    );
  }

  const { data: claimedShop, error: shopErr } = await supabase
    .from("shops")
    .update({ owner_id: user.id })
    .eq("id", invite.shop_id)
    .is("owner_id", null)
    .select("id")
    .maybeSingle();
  if (shopErr) {
    console.error("[vendor/claim] shop update failed:", shopErr);
    return Response.json({ error: "Could not claim shop" }, { status: 500 });
  }
  if (!claimedShop) {
    const { data: alreadyMine } = await supabase
      .from("shops")
      .select("id")
      .eq("id", invite.shop_id)
      .eq("owner_id", user.id)
      .maybeSingle();
    if (!alreadyMine) {
      return Response.json({ error: "Shop has already been claimed" }, { status: 409 });
    }
  }

  await supabase
    .from("vendor_invites")
    .update({ claimed_by: user.id, claimed_at: new Date().toISOString() })
    .eq("token", tokenHash);

  return Response.json({ shopId: invite.shop_id });
}
