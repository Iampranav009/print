export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MiB

const UUID_RE_STR =
  "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const UUID_EXACT_RE = new RegExp(`^${UUID_RE_STR}$`, "i");
const VIRTUAL_SHOP_ID = "00000000-0000-0000-0000-000000000001";

export function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_EXACT_RE.test(value.trim());
}

export async function safeParseJson<
  T extends object = Record<string, unknown>,
>(
  req: Request
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        ok: false,
        response: Response.json({ error: "Invalid JSON body" }, { status: 400 }),
      };
    }
    return { ok: true, data: parsed as T };
  } catch {
    return {
      ok: false,
      response: Response.json({ error: "Invalid JSON body" }, { status: 400 }),
    };
  }
}

export const VALID_UPLOAD_PATH_RE = new RegExp(
  `^(?:virtual|${UUID_RE_STR})(?:\\/${UUID_RE_STR})?\\/${UUID_RE_STR}\\.(?:pdf|jpe?g|png)$`,
  "i"
);

export type SniffedMime = "application/pdf" | "image/jpeg" | "image/png";

/**
 * Validates that an uploaded storage path has the expected
 * `<shop-or-virtual>/<userId>/<uuid>.<ext>` (or legacy `<shop-or-virtual>/<uuid>.<ext>`)
 * shape without traversal segments, and optionally matches the target `shopId` and `userId`.
 */
export function isValidUploadPath(
  filePath: string,
  expectedShopId?: string,
  expectedUserId?: string
): boolean {
  if (!filePath || filePath.includes("..") || filePath.includes("\\")) {
    return false;
  }
  if (!VALID_UPLOAD_PATH_RE.test(filePath)) {
    return false;
  }
  const parts = filePath.split("/");
  if (expectedUserId) {
    if (parts.length !== 3) return false;
    if (parts[1]?.toLowerCase() !== expectedUserId.toLowerCase()) {
      return false;
    }
  }
  if (!expectedShopId) return true;

  const prefix = parts[0]?.toLowerCase();
  const normalizedShopId = expectedShopId.toLowerCase();
  if (prefix === "virtual") return true;
  if (normalizedShopId === VIRTUAL_SHOP_ID && prefix === "virtual") return true;
  return prefix === normalizedShopId;
}

/**
 * Sniffs file type strictly from magic bytes (%PDF-, JPEG FF D8 FF, PNG 89 50 4E 47).
 * Returns null for any unsupported or spoofed payload.
 */
export function detectMimeFromMagicBytes(bytes: Uint8Array): SniffedMime | null {
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d // -
  ) {
    return "application/pdf";
  }

  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "image/jpeg";
  }

  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  return null;
}

export async function readCheckedBlobBytes(
  fileData: Blob,
  maxBytes = MAX_UPLOAD_BYTES
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; status: number; error: string }> {
  if (typeof fileData.size === "number") {
    if (fileData.size <= 0) {
      return { ok: false, status: 400, error: "Uploaded file is empty" };
    }
    if (fileData.size > maxBytes) {
      return {
        ok: false,
        status: 413,
        error: `File too large. Max ${Math.floor(maxBytes / 1024 / 1024)} MB.`,
      };
    }
  }

  const buffer = await fileData.arrayBuffer();
  if (buffer.byteLength <= 0) {
    return { ok: false, status: 400, error: "Uploaded file is empty" };
  }
  if (buffer.byteLength > maxBytes) {
    return {
      ok: false,
      status: 413,
      error: `File too large. Max ${Math.floor(maxBytes / 1024 / 1024)} MB.`,
    };
  }

  return { ok: true, bytes: new Uint8Array(buffer) };
}
