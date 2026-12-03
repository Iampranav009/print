import type { Pricing, PrintOptions, PriceBreakdown } from "@printbuddy/shared";

// Practical print cap; also bounds PDF parsing work (PDF-bomb guard).
export const MAX_TOTAL_PAGES = 1000;
export const MAX_COPIES = 99;
const MAX_PAGE_RANGE_PARTS = 200;

export function parsePageRange(
  range: string | null,
  totalPages: number
): number {
  if (!Number.isInteger(totalPages) || totalPages < 1 || totalPages > MAX_TOTAL_PAGES) {
    throw new Error(`Document page count must be between 1 and ${MAX_TOTAL_PAGES}`);
  }
  if (!range) return totalPages;

  const parts = range.split(",");
  if (parts.length > MAX_PAGE_RANGE_PARTS) {
    throw new Error(`Page range cannot contain more than ${MAX_PAGE_RANGE_PARTS} segments`);
  }

  const intervals: Array<[number, number]> = [];
  for (const part of parts) {
    const match = /^(\d+)(?:-(\d+))?$/.exec(part.trim());
    if (!match) throw new Error("Enter a valid page range, such as 1-3,5");
    const start = Number(match[1]);
    const end = Number(match[2] ?? match[1]);
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 1 ||
      end > totalPages ||
      end < start
    ) {
      throw new Error("Page range is outside this document");
    }
    intervals.push([start, end]);
  }

  intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  let count = 0;
  let [curStart, curEnd] = intervals[0];
  for (let i = 1; i < intervals.length; i++) {
    const [s, e] = intervals[i];
    if (s <= curEnd + 1) {
      if (e > curEnd) curEnd = e;
    } else {
      count += curEnd - curStart + 1;
      curStart = s;
      curEnd = e;
    }
  }
  count += curEnd - curStart + 1;
  return count;
}

export function computePrice(
  pricing: Pricing,
  options: PrintOptions,
  totalPages: number
): PriceBreakdown {
  if (!Number.isInteger(totalPages) || totalPages < 1 || totalPages > MAX_TOTAL_PAGES) {
    throw new Error(`Document page count must be between 1 and ${MAX_TOTAL_PAGES}`);
  }
  if (!Number.isInteger(options.copies) || options.copies < 1 || options.copies > MAX_COPIES) {
    throw new Error(`Copies must be between 1 and ${MAX_COPIES}`);
  }
  if (![1, 2, 4, 6, 9].includes(options.numberUp)) throw new Error("Unsupported pages per sheet");
  const selected_pages = parsePageRange(options.pageRange, totalPages);
  const number_up = Math.max(options.numberUp || 1, 1);
  const sides = Math.ceil(selected_pages / number_up);

  const per_side_base = options.color
    ? pricing.color_page_paise
    : pricing.bw_page_paise;

  const a3_applied = options.paper === "A3";
  let per_side = a3_applied
    ? Math.round(per_side_base * Number(pricing.a3_multiplier))
    : per_side_base;

  const media_type_surcharge =
    pricing.media_type_surcharges?.[options.mediaType || "plain"] ?? 0;
  per_side += media_type_surcharge;

  const copies = options.copies;
  let subtotal = per_side * sides * copies;

  const duplex_factor_applied = options.duplex ? Number(pricing.duplex_factor) : 1;
  subtotal = options.duplex
    ? Math.round(per_side * (Math.floor(sides / 2) * 2 * duplex_factor_applied + sides % 2) * copies)
    : subtotal;

  const min_charge_applied = subtotal < pricing.min_charge_paise;
  const price_paise = Math.max(subtotal, pricing.min_charge_paise);

  return {
    selected_pages,
    number_up,
    sides,
    copies,
    per_side_base,
    a3_applied,
    media_type_surcharge,
    duplex_factor_applied,
    subtotal,
    min_charge_applied,
    price_paise,
  };
}
