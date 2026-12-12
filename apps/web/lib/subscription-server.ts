import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient as createServerSupabase } from "@/lib/supabase/server";
import { getSupabase } from "@/lib/supabase";
import {
  SHOP_SUBSCRIPTION_COLUMNS,
  buildSummary,
  countUsageMany,
  getEntitlement,
  type ShopSubscriptionFields,
} from "@/lib/subscription";
import type { AdminSubscriptionRow } from "@/lib/subscription-types";

export interface OwnerShop extends ShopSubscriptionFields {
  id: string;
  name: string;
  virtual_mode: boolean | null;
  contact_email: string | null;
  contact_phone: string | null;
}

/** Resolves the signed-in vendor's shop (never from the request body). */
export async function getOwnerShop(): Promise<
  | { ok: true; user: { id: string; email?: string | null; user_metadata?: Record<string, unknown> }; shop: OwnerShop }
  | { ok: false; response: Response }
> {
  const authed = await createServerSupabase();
  const { data: { user } } = await authed.auth.getUser();
  if (!user) return { ok: false, response: Response.json({ error: "Unauthorized" }, { status: 401 }) };
  const { data: shop } = await getSupabase()
    .from("shops")
    .select(`id, name, virtual_mode, contact_email, contact_phone, ${SHOP_SUBSCRIPTION_COLUMNS}`)
    .eq("owner_id", user.id)
    .maybeSingle();
  if (!shop) return { ok: false, response: Response.json({ error: "No shop assigned to this account" }, { status: 404 }) };
  return { ok: true, user, shop: shop as unknown as OwnerShop };
}

/** Audit log row. Failures are logged, never thrown (the main write already happened). */
export async function logSubscriptionEvent(
  supabase: SupabaseClient,
  shopId: string,
  kind: string,
  actor: string | null,
  details: Record<string, unknown> = {}
) {
  const { error } = await supabase.from("subscription_events").insert({ shop_id: shopId, kind, actor, details });
  if (error) console.error("[subscription] event log failed:", error);
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const ADMIN_SHOP_COLUMNS = `id, name, owner_id, contact_email, contact_phone, created_at, ${SHOP_SUBSCRIPTION_COLUMNS}`;

export interface AdminShopRecord extends ShopSubscriptionFields {
  id: string;
  name: string;
  owner_id: string;
  contact_email: string | null;
  contact_phone: string | null;
  created_at: string;
}

/** Joins owner profile + usage onto shop records. Owner contact: shop contact fields first, vendor profile phone as fallback. */
export async function buildAdminRows(
  supabase: SupabaseClient,
  shops: AdminShopRecord[],
  now: Date = new Date()
): Promise<AdminSubscriptionRow[]> {
  const ownerIds = Array.from(new Set(shops.map((s) => s.owner_id)));
  // Profiles and per-shop usage counts are independent: fetch them together.
  const [{ data: profiles }, usage] = await Promise.all([
    ownerIds.length
      ? supabase.from("vendor_profiles").select("user_id, full_name, phone").in("user_id", ownerIds)
      : Promise.resolve({ data: [] as { user_id: string; full_name: string; phone: string }[] }),
    countUsageMany(supabase, shops.map((s) => ({ id: s.id, since: getEntitlement(s, now).usageSince }))).catch(
      () => new Map<string, number>()
    ),
  ]);
  const byOwner = new Map((profiles ?? []).map((p) => [p.user_id, p]));
  return shops.map((s) => {
    const profile = byOwner.get(s.owner_id);
    return {
      ...buildSummary(s.id, s, usage.get(s.id) ?? 0, now),
      shop_name: s.name,
      owner_name: profile?.full_name ?? null,
      phone: s.contact_phone || profile?.phone || null,
      email: s.contact_email || null,
      created_at: s.created_at,
    };
  });
}
