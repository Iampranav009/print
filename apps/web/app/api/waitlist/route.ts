import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(req: Request) {
  let raw: Record<string, unknown>;
  try {
    raw = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  const email = typeof raw.email === "string" ? raw.email.trim().toLowerCase() : "";
  const shopName = typeof raw.shop_name === "string" ? raw.shop_name.trim() : "";
  const city = typeof raw.city === "string" ? raw.city.trim() : "";
  const message = typeof raw.message === "string" ? raw.message.trim() : "";

  if (!name || !email || !shopName || !city) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
  }
  if (name.length > 120 || shopName.length > 160 || city.length > 100 || message.length > 2000) {
    return NextResponse.json({ error: "One or more fields exceed maximum length" }, { status: 400 });
  }
  if (email.length > 254 || !EMAIL_RE.test(email)) {
    return NextResponse.json({ error: "Enter a valid email address" }, { status: 400 });
  }

  const supabase = await createClient();
  const { error } = await supabase.from("waitlist").insert({
    name,
    email,
    shop_name: shopName,
    city,
    message: message || null,
  });

  if (error) {
    console.error("[waitlist] insert failed", error);
    return NextResponse.json({ error: "Could not save waitlist request" }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
