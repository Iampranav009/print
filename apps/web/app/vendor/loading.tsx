export default function VendorLoading() {
  return (
    <div className="p-6 space-y-6" aria-busy="true" aria-label="Loading vendor portal">
      <div className="flex items-center justify-between">
        <div className="h-8 w-48 rounded-xl bg-zinc-200/70 animate-pulse" />
        <div className="h-9 w-28 rounded-xl bg-zinc-200/70 animate-pulse" />
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="h-28 rounded-2xl bg-zinc-200/60 animate-pulse" />
        <div className="h-28 rounded-2xl bg-zinc-200/60 animate-pulse" />
        <div className="h-28 rounded-2xl bg-zinc-200/60 animate-pulse" />
      </div>
      <div className="h-64 rounded-2xl bg-zinc-200/50 animate-pulse" />
    </div>
  );
}
