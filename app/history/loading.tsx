export default function HistoryLoading() {
  return (
    <div className="app-page app-screen flex min-w-0 animate-pulse flex-col gap-6 py-4 md:py-8" aria-busy="true">
      <div className="h-7 w-40 rounded-lg bg-slate-100" />
      <div className="h-12 w-56 rounded-lg bg-slate-100" />
      <div className="h-44 rounded-2xl bg-slate-100" />
      <div className="space-y-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="flex items-center gap-3.5">
            <div className="h-12 w-12 rounded-2xl bg-slate-100" />
            <div className="h-5 flex-1 rounded-lg bg-slate-100" />
          </div>
        ))}
      </div>
    </div>
  );
}
