export default function DashboardLoading() {
  return (
    <div className="app-page app-screen flex min-w-0 animate-pulse flex-col gap-6 py-4 md:py-8" aria-busy="true">
      <div className="h-7 w-44 rounded-lg bg-slate-100" />
      <div className="h-14 w-64 rounded-lg bg-slate-100" />
      <div className="h-24 rounded-lg bg-slate-100" />
      <div className="app-section space-y-4">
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
