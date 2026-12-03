export default function AppLoading() {
  return (
    <div className="min-h-full px-4 pt-6 pb-28 space-y-5" aria-busy="true" aria-label="Loading page">
      <div className="flex items-center justify-between">
        <div className="h-8 w-32 rounded-xl bg-black/[0.06] animate-pulse" />
        <div className="h-10 w-10 rounded-full bg-black/[0.06] animate-pulse" />
      </div>
      <div className="h-44 rounded-[28px] bg-black/[0.06] animate-pulse" />
      <div className="space-y-3">
        <div className="h-20 rounded-[20px] bg-black/[0.05] animate-pulse" />
        <div className="h-20 rounded-[20px] bg-black/[0.05] animate-pulse" />
      </div>
    </div>
  );
}
