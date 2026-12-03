import crypto from "crypto";
import { runCleanup } from "@/lib/retention";

function timingSafeBearerMatch(authHeader: string | null, secret: string): boolean {
  if (!authHeader) return false;
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(authHeader);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Daily backstop (vercel.json) for when no app traffic triggers the regular cleanup.
// Vercel sends `Authorization: Bearer $CRON_SECRET`; without the env var the route stays closed.
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !timingSafeBearerMatch(req.headers.get("authorization"), secret)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  return Response.json(await runCleanup(), { headers: { "Cache-Control": "no-store" } });
}
