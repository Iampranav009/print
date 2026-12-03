// Tiny in-memory stand-in for the supabase-js query builder (only what the subscription code uses).
/* eslint-disable @typescript-eslint/no-explicit-any */
export type Row = Record<string, any>;

export function makeFakeSupabase(tables: Record<string, Row[]>, opts: { failures?: Set<string> } = {}) {
  const failures = opts.failures ?? new Set<string>();
  const from = (table: string) => {
    tables[table] ??= [];
    const filters: Array<(r: Row) => boolean> = [];
    let op: "select" | "update" | "insert" = "select";
    let patch: Row = {};
    let inserted: Row | null = null;
    let head = false;
    let counting = false;

    const exec = () => {
      if (failures.has(`${table}:${op}`)) return { data: null, error: { message: "boom" }, count: null };
      if (op === "insert") {
        inserted = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...patch };
        tables[table].push(inserted);
        return { data: [inserted], error: null, count: null };
      }
      const rows = tables[table].filter((r) => filters.every((f) => f(r)));
      if (op === "update") rows.forEach((r) => Object.assign(r, patch));
      if (counting) return { data: head ? null : rows, error: null, count: rows.length };
      return { data: rows.map((r) => ({ ...r })), error: null, count: null };
    };

    const q: Record<string, any> = {
      select: (_cols?: string, o?: { count?: string; head?: boolean }) => {
        if (o?.count) counting = true;
        head = !!o?.head;
        return q;
      },
      insert: (row: Row) => ((op = "insert"), (patch = row), q),
      update: (p: Row) => ((op = "update"), (patch = p), q),
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
      in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), q),
      is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), q),
      gte: (c: string, v: string) => (filters.push((r) => r[c] >= v), q),
      not: (c: string, _o: string, v: unknown) => (filters.push((r) => (r[c] ?? null) !== v), q),
      order: () => q,
      maybeSingle: async () => {
        const r = exec();
        return { data: r.data?.[0] ?? null, error: r.error };
      },
      single: async () => {
        const r = exec();
        return { data: r.data?.[0] ?? null, error: r.error };
      },
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(exec()).then(res, rej),
    };
    return q;
  };
  return { from };
}
