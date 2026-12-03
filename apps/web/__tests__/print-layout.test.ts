import { describe, it, expect } from "vitest";
import zlib from "node:zlib";
import { PDFDocument } from "pdf-lib";
import type { PrintOptions } from "@printbuddy/shared";
import {
  planSheet,
  slotCell,
  preparePrintPdf,
  convertImageToPdf,
  ImageNormalizationError,
  MAX_IMAGE_EDGE_PX,
} from "../lib/print-layout";

const A4: [number, number] = [595.28, 841.89];
const M = 28.35 / 2;

describe("planSheet", () => {
  it("2-up portrait pages on portrait paper: stacked, turned (like a driver)", () => {
    expect(planSheet(A4[0], A4[1], A4[0], A4[1], 2, M)).toEqual({ cols: 1, rows: 2, rotate: true });
  });
  it("4-up and 9-up keep pages upright in a square grid", () => {
    expect(planSheet(A4[0], A4[1], A4[0], A4[1], 4, M)).toEqual({ cols: 2, rows: 2, rotate: false });
    expect(planSheet(A4[0], A4[1], A4[0], A4[1], 9, M)).toEqual({ cols: 3, rows: 3, rotate: false });
  });
  it("6-up portrait pages: 2 × 3 turned", () => {
    expect(planSheet(A4[0], A4[1], A4[0], A4[1], 6, M)).toEqual({ cols: 2, rows: 3, rotate: true });
  });
  it("2-up landscape slides on landscape paper: side by side, turned", () => {
    expect(planSheet(A4[1], A4[0], A4[1], A4[0], 2, M)).toEqual({ cols: 2, rows: 1, rotate: true });
  });
  it("does not turn a small page that already fits", () => {
    expect(planSheet(A4[0], A4[1], 300, 200, 1, 28.35, true).rotate).toBe(false);
  });
});

describe("slotCell", () => {
  it("reads left-to-right, top-to-bottom when upright", () => {
    const plan = { cols: 2, rows: 2, rotate: false };
    expect([0, 1, 2, 3].map((s) => slotCell(s, plan))).toEqual([[0, 0], [1, 0], [0, 1], [1, 1]]);
  });
  it("follows the turned view when pages are rotated", () => {
    // Turned pages are read after rotating the sheet clockwise: bottom cell becomes the left one.
    expect([0, 1].map((s) => slotCell(s, { cols: 1, rows: 2, rotate: true }))).toEqual([[0, 1], [0, 0]]);
  });
});

describe("preparePrintPdf", () => {
  const options = (o: Partial<PrintOptions>): PrintOptions => ({
    copies: 1, color: false, orientation: "portrait", paper: "A4", duplex: false, duplex_edge: "long",
    pageRange: null, numberUp: 1, collate: true, quality: "normal", mediaType: "plain", reverse: false,
    scaling: "none", finishings: [], ...o,
  });
  async function sample(pages: number) {
    const pdf = await PDFDocument.create();
    for (let i = 0; i < pages; i++) pdf.addPage(A4);
    return pdf.save();
  }

  it("puts 9 pages on 2 sheets at 6-up", async () => {
    const out = await PDFDocument.load(await preparePrintPdf(await sample(9), options({ numberUp: 6 })));
    expect(out.getPageCount()).toBe(2);
  });
  it("uses landscape sheets when orientation is landscape", async () => {
    const out = await PDFDocument.load(await preparePrintPdf(await sample(1), options({ orientation: "landscape" })));
    const { width, height } = out.getPage(0).getSize();
    expect(width).toBeGreaterThan(height);
  });
  it("rejects a page range outside the document", async () => {
    await expect(preparePrintPdf(await sample(3), options({ pageRange: "2-5" }))).rejects.toThrow(/page range/i);
  });
});

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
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
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const ihdrChunk = pngChunk("IHDR", ihdr);
  if (!withPixels) {
    const iendChunk = pngChunk("IEND", new Uint8Array(0));
    const out = new Uint8Array(sig.length + ihdrChunk.length + iendChunk.length);
    out.set(sig, 0);
    out.set(ihdrChunk, sig.length);
    out.set(iendChunk, sig.length + ihdrChunk.length);
    return out;
  }
  const stride = 1 + width * 3;
  const raw = new Uint8Array(stride * height);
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
    0xff, 0xd8, // SOI
    0xff, 0xc0, // SOF0
    0x00, 0x11, // length 17
    0x08, // 8-bit precision
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03, // 3 channels (RGB)
    0x01, 0x11, 0x00,
    0x02, 0x11, 0x01,
    0x03, 0x11, 0x01,
    0xff, 0xd9, // EOI
  ]);
}

describe("convertImageToPdf", () => {
  it("converts portrait and landscape PNGs to single-page A4 PDFs preserving orientation", async () => {
    const portraitPdfBytes = await convertImageToPdf(makePng(20, 40), "image/png");
    const portraitPdf = await PDFDocument.load(portraitPdfBytes);
    expect(portraitPdf.getPageCount()).toBe(1);
    const pSize = portraitPdf.getPage(0).getSize();
    expect(pSize.width).toBeCloseTo(595.28, 1);
    expect(pSize.height).toBeCloseTo(841.89, 1);

    const landscapePdfBytes = await convertImageToPdf(makePng(40, 20), "image/png");
    const landscapePdf = await PDFDocument.load(landscapePdfBytes);
    expect(landscapePdf.getPageCount()).toBe(1);
    const lSize = landscapePdf.getPage(0).getSize();
    expect(lSize.width).toBeCloseTo(841.89, 1);
    expect(lSize.height).toBeCloseTo(595.28, 1);
  });

  it("converts portrait and landscape JPEGs to single-page A4 PDFs", async () => {
    const portraitBytes = await convertImageToPdf(makeJpegHeader(600, 900), "image/jpeg");
    const portraitPdf = await PDFDocument.load(portraitBytes);
    expect(portraitPdf.getPageCount()).toBe(1);
    const pSize = portraitPdf.getPage(0).getSize();
    expect(pSize.height).toBeGreaterThan(pSize.width);

    const landscapeBytes = await convertImageToPdf(makeJpegHeader(1600, 900), "image/jpeg");
    const landscapePdf = await PDFDocument.load(landscapeBytes);
    expect(landscapePdf.getPageCount()).toBe(1);
    const lSize = landscapePdf.getPage(0).getSize();
    expect(lSize.width).toBeGreaterThan(lSize.height);
  });

  it("rejects absurd pixel dimensions before decoding PNG or JPEG", async () => {
    await expect(
      convertImageToPdf(makePng(MAX_IMAGE_EDGE_PX + 1, 100, false), "image/png")
    ).rejects.toThrow(ImageNormalizationError);

    await expect(
      convertImageToPdf(makePng(8000, 8000, false), "image/png")
    ).rejects.toThrow(ImageNormalizationError);

    await expect(
      convertImageToPdf(makeJpegHeader(MAX_IMAGE_EDGE_PX + 500, 1000), "image/jpeg")
    ).rejects.toThrow(ImageNormalizationError);

    await expect(
      convertImageToPdf(makeJpegHeader(8000, 8000), "image/jpeg")
    ).rejects.toThrow(ImageNormalizationError);
  });
});
