// POST /api/admin/subscriptions/[shopId]/reminder { channel, message? }
// Sends NOTHING. Records a reminder_prepared event and returns the text plus wa.me / mailto / sms links.
// Automatic delivery would need a WhatsApp Business API / email service / SMS gateway account (not set up).
import { NextRequest } from "next/server";
import { getSupabase } from "@/lib/supabase";
import { requireAdmin } from "@/lib/admin";
import { safeParseJson } from "@/lib/upload-security";
import { REMINDER_CHANNELS, buildReminderLinks, buildReminderMessage } from "@/lib/subscription";
import {
  ADMIN_SHOP_COLUMNS,
  UUID_RE,
  buildAdminRows,
  logSubscriptionEvent,
  type AdminShopRecord,
} from "@/lib/subscription-server";
import type { ReminderChannel } from "@/lib/subscription-types";

const MAX_MESSAGE = 1000;

export async function POST(req: NextRequest, { params }: { params: Promise<{ shopId: string }> }) {
  const gate = await requireAdmin();
  if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });

  const { shopId } = await params;
  if (!UUID_RE.test(shopId)) return Response.json({ error: "Invalid shop id" }, { status: 400 });

  const parsed = await safeParseJson<{ channel?: unknown; message?: unknown }>(req);
  if (!parsed.ok) return parsed.response;
  const { channel, message } = parsed.data;
  if (typeof channel !== "string" || !REMINDER_CHANNELS.includes(channel as ReminderChannel)) {
    return Response.json({ error: "channel must be whatsapp, email or sms" }, { status: 400 });
  }
  if (message !== undefined && (typeof message !== "string" || message.length > MAX_MESSAGE)) {
    return Response.json({ error: `message must be a string up to ${MAX_MESSAGE} characters` }, { status: 400 });
  }

  const supabase = getSupabase();
  const { data: shop, error } = await supabase
    .from("shops")
    .select(ADMIN_SHOP_COLUMNS)
    .eq("id", shopId)
    .not("owner_id", "is", null)
    .maybeSingle();
  if (error) return Response.json({ error: "Failed to load shop" }, { status: 500 });
  if (!shop) return Response.json({ error: "Shop not found" }, { status: 404 });

  const [row] = await buildAdminRows(supabase, [shop as unknown as AdminShopRecord]);
  const text = typeof message === "string" && message.trim() ? message.trim() : buildReminderMessage({ shopName: row.shop_name, sub: row });
  const links = buildReminderLinks(row.phone, row.email, text);

  await logSubscriptionEvent(supabase, shopId, "reminder_prepared", gate.user!.id, {
    channel,
    state: row.state,
    custom_message: typeof message === "string" && !!message.trim(),
  });

  return Response.json({ channel, message: text, links });
}
