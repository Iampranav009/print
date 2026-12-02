// GET  /api/vendor/me  — returns the signed-in user's vendor profile, the
//                        shop they own, and their bank details in one call.
//                        Returns { onboarded: false, ... } when the user has
//                        no vendor profile yet (needs to onboard) or hasn't
//                        claimed a shop.
// PUT  /api/vendor/me  — upserts the vendor profile from the body.

import { NextRequest } from "next/server";
import { createClient as createServerSupabase } from "@/lib/supabase/server";
import { getSupabase } from "@/lib/supabase";
import { getVendorMeData } from "@/lib/vendor-server";

interface VendorProfileBody {
  full_name?: string;
  phone?: string;
  address?: string;
}

export async function GET(_req: NextRequest) {
  const authed = await createServerSupabase();
  const { data: { user } } = await authed.auth.getUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const data = await getVendorMeData(user);
    return Response.json(data);
  } catch (err) {
    console.error("[vendor/me] failed:", err);
    return Response.json({ error: "Could not load vendor profile" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const authed = await createServerSupabase();
  const { data: { user } } = await authed.auth.getUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await req.json()) as VendorProfileBody;
  if (!body.full_name?.trim() || !body.phone?.trim()) {
    return Response.json({ error: "full_name and phone are required" }, { status: 400 });
  }

  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("vendor_profiles")
    .upsert(
      {
        user_id: user.id,
        full_name: body.full_name.trim(),
        phone: body.phone.trim(),
        address: body.address?.trim() ?? null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" }
    )
    .select()
    .single();

  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ profile: data });
}
