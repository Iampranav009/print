import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { authFailurePath, getAuthOrigin, safeAuthNext } from "@/lib/auth-navigation";

export async function GET(req: NextRequest) {
  const origin = getAuthOrigin(req.nextUrl.origin);
  const next = safeAuthNext(req.nextUrl.searchParams.get("next"));

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}`,
      },
    });

    if (error || !data?.url) {
      console.error("Google OAuth error:", error);
      return NextResponse.redirect(`${origin}${authFailurePath(next, "oauth_init_failed")}`);
    }

    return NextResponse.redirect(data.url);
  } catch (err) {
    console.error("OAuth route error:", err);
    return NextResponse.redirect(`${origin}${authFailurePath(next, "oauth_init_failed")}`);
  }
}
