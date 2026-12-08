import { describe, it, expect, vi, beforeEach } from "vitest";
import zlib from "node:zlib";
import type { NextRequest } from "next/server";
import { PDFDocument } from "pdf-lib";

const SHOP_ID = "22222222-2222-2222-2222-222222222222";
const USER_ID = "33333333-3333-3333-3333-333333333333";
const FILE_ID = "66666666-6666-6666-6666-666666666666";
const JOB_ID = "11111111-1111-1111-1111-111111111111";

const {
  mockDownload,
  mockUpload,
  mockRemove,
  mockJobInsert,
  mockPaymentUpsert,
} = vi.hoisted(() => ({
  mockDownload: vi.fn(),
  mockUpload: vi.fn(),
  mockRemove: vi.fn(),
  mockJobInsert: vi.fn(),
  mockPaymentUpsert: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: { id: USER_ID, email: "user@example.com", user_metadata: {} } },
      }),
    },
  }),
}));

// after() only works inside a request; run its callback right away in tests.
vi.mock("next/server", async (orig) => ({
  ...(await orig<typeof import("next/server")>()),
  after: (fn: () => unknown) => void fn(),
}));

vi.mock("@/lib/retention", () => ({
  scheduleCleanup: vi.fn(),
}));

vi.mock("@/lib/cashfree", () => ({
  isCashfreeProduction: () => false,
  createOrder: vi.fn(async () => ({
    orderId: "cf_order_img_1",
    paymentSessionId: "sess_img_1",
  })),
}));

vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({
    storage: {
      from: () => ({
        download: mockDownload,
        upload: mockUpload,
        remove: mockRemove,
      }),
    },
    from: (table: string) => {
      if (table === "shops") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: SHOP_ID,
                  status: "active",
                  virtual_mode: false,
                  cash_payments_enabled: true,
                  online_payments_enabled: true,
                },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "pricing") {
        return {
          select: () => ({
            eq: () => ({
              single: async () => ({
                data: {
                  bw_page_paise: 200,
                  color_page_paise: 1000,
                  a3_multiplier: 2,
                  duplex_factor: 1,
                  min_charge_paise: 300,
                  media_type_surcharges: {},
                },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "printers") {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: () => ({
                  maybeSingle: async () => ({
                    data: { capabilities: null, color_enabled: true, duplex_enabled: true, mode: "real", online: true, status: "online", last_seen_at: new Date().toISOString() },
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === "payments") {
        return {
          insert: async () => ({ error: null }),
          upsert: mockPaymentUpsert,
        };
      }
      // print_jobs
      return {
        insert: (payload: Record<string, unknown>) => {
          mockJobInsert(payload);
          return {
            select: () => ({
              single: async () => ({ data: { id: JOB_ID }, error: null }),
            }),
          };
        },
        update: () => ({
          eq: async () => ({ error: null }),
        }),
        delete: () => ({
          eq: async () => ({ error: null }),
        }),
      };
    },
  }),
}));

import { POST as createJob } from "../app/api/jobs/route";
import { POST as countPages } from "../app/api/uploads/page-count/route";

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

function makePng(width: number, height: number, withPixels = true): Uint8Array {
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, width, false);
  iv.setUint32(4, height, false);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const ihdrChunk = pngChunk("IHDR", ihdr);
  if (!withPixels) {
    const iendChunk = pngChunk("IEND", new Uint8Array(0));
    const out = new Uint8Array(sig.length + ihdrChunk.length + iendChunk.length);
    out.set(sig, 0);
    out.set(ihdrChunk, sig.length);
    out.set(iendChunk, sig.length + ihdrChunk.length);
    return out;
  }
  const raw = new Uint8Array((1 + width * 3) * height);
  const idatChunk = pngChunk("IDAT", new Uint8Array(zlib.deflateSync(raw)));
  const iendChunk = pngChunk("IEND", new Uint8Array(0));
  const out = new Uint8Array(sig.length + ihdrChunk.length + idatChunk.length + iendChunk.length);
  let pos = 0;
  for (const part of [sig, ihdrChunk, idatChunk, iendChunk]) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

function makeJpegHeader(width: number, height: number): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xc0,
    0x00, 0x11,
    0x08,
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03,
    0x01, 0x11, 0x00,
    0x02, 0x11, 0x01,
    0x03, 0x11, 0x01,
    0xff, 0xd9,
  ]);
}

function blobOf(bytes: Uint8Array): Blob {
  return {
    size: bytes.byteLength,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  } as unknown as Blob;
}

describe("Server-side JPEG/PNG normalization to print-ready PDF", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUpload.mockResolvedValue({ error: null });
    mockRemove.mockResolvedValue({ error: null });
    mockPaymentUpsert.mockResolvedValue({ error: null });
  });

  it("POST /api/jobs converts JPEG & PNG uploads to 1-page PDFs, prices 1 page, and deletes raw image", async () => {
    for (const [ext, bytes] of [
      ["jpg", makeJpegHeader(800, 600)],
      ["png", makePng(20, 30)],
    ] as const) {
      vi.clearAllMocks();
      const rawPath = `${SHOP_ID}/${USER_ID}/${FILE_ID}.${ext}`;
      mockDownload.mockResolvedValueOnce({ data: blobOf(bytes), error: null });

      const req = new Request("http://localhost/api/jobs", {
        method: "POST",
        body: JSON.stringify({
          shopId: SHOP_ID,
          filePath: rawPath,
          options: { copies: 1, color: false, orientation: "portrait", paper: "A4", duplex: false },
          withOrder: false,
        }),
      }) as unknown as NextRequest;

      const res = await createJob(req);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.pages).toBe(1);
      expect(body.totalPages).toBe(1);
      expect(body.pricePaise).toBe(300); // min_charge_paise

      expect(mockUpload).toHaveBeenCalledTimes(1);
      const [uploadedPath, uploadedBytes, uploadOpts] = mockUpload.mock.calls[0];
      expect(uploadedPath).toMatch(new RegExp(`^${SHOP_ID}/${USER_ID}/.+\\.layout\\.pdf$`));
      expect(uploadOpts).toEqual({ contentType: "application/pdf" });
      const pdfDoc = await PDFDocument.load(uploadedBytes as Uint8Array);
      expect(pdfDoc.getPageCount()).toBe(1);

      expect(mockJobInsert).toHaveBeenCalledTimes(1);
      const inserted = mockJobInsert.mock.calls[0][0];
      expect(inserted.file_path).toBe(uploadedPath);
      expect(inserted.file_mime).toBe("application/pdf");
      expect(inserted.pages).toBe(1);

      expect(mockRemove).toHaveBeenCalledWith([rawPath]);
    }
  });

  it("POST /api/jobs and POST /api/uploads/page-count reject oversized image dimensions with 422", async () => {
    const oversizedPng = makePng(20_000, 100, false);
    const pngPath = `${SHOP_ID}/${USER_ID}/${FILE_ID}.png`;

    mockDownload.mockResolvedValueOnce({ data: blobOf(oversizedPng), error: null });
    const countRes = await countPages(
      new Request("http://localhost/api/uploads/page-count", {
        method: "POST",
        body: JSON.stringify({ path: pngPath }),
      }) as unknown as NextRequest
    );
    expect(countRes.status).toBe(422);

    mockDownload.mockResolvedValueOnce({ data: blobOf(oversizedPng), error: null });
    const jobRes = await createJob(
      new Request("http://localhost/api/jobs", {
        method: "POST",
        body: JSON.stringify({
          shopId: SHOP_ID,
          filePath: pngPath,
          options: { copies: 1, color: false, orientation: "portrait", paper: "A4", duplex: false },
          withOrder: false,
        }),
      }) as unknown as NextRequest
    );
    expect(jobRes.status).toBe(422);
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockJobInsert).not.toHaveBeenCalled();
  });

  it("POST /api/uploads/page-count returns pageCount 1 for valid JPEG and PNG", async () => {
    const jpgPath = `${SHOP_ID}/${USER_ID}/${FILE_ID}.jpg`;
    mockDownload.mockResolvedValueOnce({ data: blobOf(makeJpegHeader(600, 800)), error: null });
    const jpgRes = await countPages(
      new Request("http://localhost/api/uploads/page-count", {
        method: "POST",
        body: JSON.stringify({ path: jpgPath }),
      }) as unknown as NextRequest
    );
    expect(jpgRes.status).toBe(200);
    expect(await jpgRes.json()).toEqual({ pageCount: 1, mime: "image/jpeg" });

    const pngPath = `${SHOP_ID}/${USER_ID}/${FILE_ID}.png`;
    mockDownload.mockResolvedValueOnce({ data: blobOf(makePng(16, 24)), error: null });
    const pngRes = await countPages(
      new Request("http://localhost/api/uploads/page-count", {
        method: "POST",
        body: JSON.stringify({ path: pngPath }),
      }) as unknown as NextRequest
    );
    expect(pngRes.status).toBe(200);
    expect(await pngRes.json()).toEqual({ pageCount: 1, mime: "image/png" });
  });
});
