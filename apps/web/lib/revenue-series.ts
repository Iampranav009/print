// India-time (IST) date ranges and revenue/prints buckets for the admin payouts dashboards.

export type Granularity = "day" | "week" | "month";

export const REVENUE_STATUSES = ["paid", "dispatched", "printing", "awaiting_release", "released", "printed"];

const IST_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 731;

export interface SeriesRow {
  created_at: string;
  price_paise: number;
  pages?: number | null;
  copies?: number | null;
  color?: boolean | null;
}

export interface Bucket {
  bucket: string;
  prints: number;
  color_prints: number;
  bw_prints: number;
  revenue_paise: number;
}

/** IST calendar day (YYYY-MM-DD) of an instant. */
export function indiaDay(at: string | Date): string {
  return new Date(new Date(at).getTime() + IST_MS).toISOString().slice(0, 10);
}

/** UTC instant at which an IST calendar day starts. */
export function indiaDayStart(day: string): Date {
  return new Date(Date.parse(`${day}T00:00:00Z`) - IST_MS);
}

function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** Bucket key: the day, the Monday of its week, or YYYY-MM. */
export function bucketKey(day: string, g: Granularity): string {
  if (g === "month") return day.slice(0, 7);
  if (g === "week") {
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay() || 7;
    return addDays(day, 1 - weekday);
  }
  return day;
}

/** Validates ?from&to&granularity (IST days, inclusive). Defaults: last 30 days, daily. */
export function parseRange(
  fromRaw: string | null,
  toRaw: string | null,
  granularityRaw: string | null,
  now = new Date()
): { from: string; to: string; granularity: Granularity; since: string; until: string } | string {
  const granularity = (granularityRaw ?? "day") as Granularity;
  if (!["day", "week", "month"].includes(granularity)) return "granularity must be day, week or month";
  const to = toRaw ?? indiaDay(now);
  const from = fromRaw ?? addDays(to, -29);
  // Round-trip rejects calendar rollover such as 2026-02-31 (which Date.parse turns into March 3).
  const realDay = (d: string) => !Number.isNaN(Date.parse(d)) && new Date(Date.parse(d)).toISOString().slice(0, 10) === d;
  if (!DATE_RE.test(from) || !DATE_RE.test(to) || !realDay(from) || !realDay(to)) {
    return "from and to must be YYYY-MM-DD";
  }
  const days = (Date.parse(to) - Date.parse(from)) / DAY_MS;
  if (days < 0) return "from must be on or before to";
  if (days > MAX_RANGE_DAYS) return "Range can be at most 2 years";
  return {
    from,
    to,
    granularity,
    since: indiaDayStart(from).toISOString(),
    until: indiaDayStart(addDays(to, 1)).toISOString(),
  };
}

/** Zero-filled buckets from..to with every row added to its bucket. */
export function buildSeries(rows: SeriesRow[], from: string, to: string, g: Granularity): Bucket[] {
  const buckets = new Map<string, Bucket>();
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const key = bucketKey(day, g);
    if (!buckets.has(key)) buckets.set(key, { bucket: key, prints: 0, color_prints: 0, bw_prints: 0, revenue_paise: 0 });
  }
  for (const row of rows) {
    const b = buckets.get(bucketKey(indiaDay(row.created_at), g));
    if (!b) continue;
    const sheets = Number(row.pages ?? 0) * Number(row.copies ?? 1);
    b.prints += sheets;
    if (row.color) b.color_prints += sheets;
    else b.bw_prints += sheets;
    b.revenue_paise += Number(row.price_paise || 0);
  }
  return Array.from(buckets.values());
}

/** Revenue totals for today, this week (from Monday), this month and lifetime, in IST. */
export function periodTotals(rows: SeriesRow[], now = new Date()) {
  const today = indiaDay(now);
  const weekStart = bucketKey(today, "week");
  const month = today.slice(0, 7);
  const totals = { today_paise: 0, week_paise: 0, month_paise: 0, lifetime_paise: 0, lifetime_prints: 0 };
  for (const row of rows) {
    const day = indiaDay(row.created_at);
    const paise = Number(row.price_paise || 0);
    totals.lifetime_paise += paise;
    totals.lifetime_prints += Number(row.pages ?? 0) * Number(row.copies ?? 1);
    if (day.slice(0, 7) === month) totals.month_paise += paise;
    if (day >= weekStart && day <= today) totals.week_paise += paise;
    if (day === today) totals.today_paise += paise;
  }
  return totals;
}
