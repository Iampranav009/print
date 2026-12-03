// POST /api/uploads — mint a Supabase signed upload URL for a customer's
// file. Accepts either the original field names (mime, size) or the newer
// ones the mobile app sends (mimeType, fileSize, fileName). Returns both
// `filePath`/`path` and `mime` so existing and current callers all work.

import { getSupabase } from "@/lib/supabase";
import { createClient as createServerSupabase } from "@/lib/supabase/server";
import { isValidUuid } from "@/lib/upload-security";
import { NextRequest } from "next/server";
import crypto from "crypto";

const ALLOWED_MIMES = ["application/pdf", "image/jpeg", "image/png"];
const MAX_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB

interface UploadBody {
  mime?: string;
  mimeType?: string;
  size?: number;
  fileSize?: number;
  shopId?: string;
  fileName?: string;
}

export async function POST(req: NextRequest) {
  const authed = await createServerSupabase();
  const { data: { user } } = await authed.auth.getUser();
  if (!user) return Response.json({ error: "Sign in to upload a document." }, { status: 401 });

  let body: UploadBody;
  try {
    body = (await req.json()) as UploadBody;
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  // Accept both { mime, size } and { mimeType, fileSize } — Anti Gravity's
  // rewrite of the print page uses the second set.
  const mime = body.mime ?? body.mimeType;
  const size = body.size ?? body.fileSize;
  const rawShopId = typeof body.shopId === "string" ? body.shopId.trim() : undefined;
  if (rawShopId && rawShopId !== "virtual" && !isValidUuid(rawShopId)) {
    return Response.json({ error: "Invalid shopId" }, { status: 400 });
  }
  const shopId = rawShopId || "virtual";

  if (!mime || !ALLOWED_MIMES.includes(mime)) {
    return Response.json(
      {
        error: `Unsupported file type${mime ? ` "${mime}"` : ""}. Allowed: PDF, JPG, PNG.`,
      },
      { status: 400 }
    );
  }

  if (typeof size !== "number" || size <= 0) {
    return Response.json(
      { error: "File size is required" },
      { status: 400 }
    );
  }

  if (size > MAX_SIZE_BYTES) {
    return Response.json(
      { error: `File too large. Max ${MAX_SIZE_BYTES / 1024 / 1024} MB.` },
      { status: 400 }
    );
  }

  const ext =
    mime === "application/pdf" ? "pdf" : mime === "image/jpeg" ? "jpg" : "png";
  const filePath = `${shopId}/${user.id}/${crypto.randomUUID()}.${ext}`;

  const supabase = getSupabase();
  const { data, error } = await supabase.storage
    .from("documents")
    .createSignedUploadUrl(filePath);

  if (error || !data) {
    console.error("[uploads] createSignedUploadUrl failed", error);
    return Response.json(
      { error: "Failed to create upload URL" },
      { status: 500 }
    );
  }

  return Response.json({
    signedUrl: data.signedUrl,
    token: data.token,
    // Both field names for back-compat with older callers.
    filePath,
    path: filePath,
    mime,
  });
}
