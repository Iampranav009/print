// GET /api/vendor/subscription — entitlement + usage for the signed-in vendor's shop.
import { getSupabase } from "@/lib/supabase";
import { getShopSubscription } from "@/lib/subscription";
import { getOwnerShop } from "@/lib/subscription-server";

export async function GET() {
  const gate = await getOwnerShop();
  if (!gate.ok) return gate.response;
  try {
    return Response.json({ subscription: await getShopSubscription(getSupabase(), gate.shop.id) });
  } catch (err) {
    console.error("[vendor/subscription] GET failed:", err);
    return Response.json({ error: "Could not load subscription" }, { status: 500 });
  }
}
