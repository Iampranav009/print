// POST /api/uploads/page-count — count pages in an already-uploaded file.
// Accepts { filePath } or { path }. Ignores client-supplied MIME and derives
// file type strictly from magic bytes (%PDF-, JPEG, PNG).

import { getSupabase } from "@/lib/supabase";
import { createClient as createServerSupabase } from "@/lib/supabase/server";
import {
  detectMimeFromMagicBytes,
  isValidUploadPath,
  readCheckedBlobBytes,
} from "@/lib/upload-security";
import { convertImageToPdf } from "@/lib/print-layout";
import { MAX_TOTAL_PAGES } from "@/lib/pricing";
import { PDFDocument } from "pdf-lib";
import { NextRequest } from "next/server";

interface Body {
  filePath?: string;
  path?: string;
}

export async function POST(req: NextRequest) {
  const authed = await createServerSupabase();
  const { data: { user } } = await authed.auth.getUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const filePath = typeof (body.filePath ?? body.path) === "string"
    ? (body.filePath ?? body.path)!.trim()
    : "";
  if (!filePath) {
    return Response.json({ error: "Missing filePath" }, { status: 400 });
  }
  if (!isValidUploadPath(filePath, undefined, user.id)) {
    return Response.json({ error: "Invalid filePath" }, { status: 400 });
  }

  const supabase = getSupabase();
  const { data: fileData, error } = await supabase.storage
    .from("documents")
    .download(filePath);

  if (error || !fileData) {
    return Response.json({ error: "File not found" }, { status: 404 });
  }

  const readRes = await readCheckedBlobBytes(fileData);
  if (!readRes.ok) {
    return Response.json({ error: readRes.error }, { status: readRes.status });
  }

  const mime = detectMimeFromMagicBytes(readRes.bytes);
  if (!mime) {
    return Response.json(
      { error: "Unsupported file format. Only PDF, JPG, and PNG are allowed." },
      { status: 415 }
    );
  }

  let pdfBytes: Uint8Array;
  if (mime === "application/pdf") {
    pdfBytes = readRes.bytes;
  } else {
    try {
      pdfBytes = await convertImageToPdf(readRes.bytes, mime);
    } catch (err) {
      return Response.json(
        { error: err instanceof Error ? err.message : "Could not process uploaded image" },
        { status: 422 }
      );
    }
  }

  try {
    const pdf = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
    const pageCount = pdf.getPageCount();
    if (pageCount > MAX_TOTAL_PAGES) {
      return Response.json(
        { error: `This document has ${pageCount} pages. The maximum is ${MAX_TOTAL_PAGES} pages per print job; please split it into smaller files.` },
        { status: 422 }
      );
    }
    return Response.json({ pageCount, mime });
  } catch {
    return Response.json({ error: "Could not read PDF" }, { status: 422 });
  }
}
