// Several widgets (top bar pill, sidebar card, printer page) read GET /api/vendor/printer.
// Sharing one in-flight/recent request stops them from each hitting the database on every tick.
let last: { at: number; promise: Promise<unknown> } | null = null;

export function fetchPrinterFeed<T = unknown>(maxAgeMs = 4000): Promise<T> {
  if (last && Date.now() - last.at < maxAgeMs) return last.promise as Promise<T>;
  const promise = fetch("/api/vendor/printer", { cache: "no-store" }).then((res) => {
    if (!res.ok) throw new Error("Printer status unavailable");
    return res.json();
  });
  const entry = { at: Date.now(), promise };
  last = entry;
  promise.catch(() => {
    if (last === entry) last = null;
  });
  return promise as Promise<T>;
}
