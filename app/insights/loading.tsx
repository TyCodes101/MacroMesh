export default function InsightsLoading() {
  return (
    <div className="app-page app-screen flex min-w-0 animate-pulse flex-col gap-6 py-4 md:py-8" aria-busy="true">
      <div className="h-8 w-36 rounded-lg bg-slate-100" />
      <div className="h-60 rounded-2xl bg-slate-100" />
      <div className="app-section space-y-4">
        {Array.from({ length: 5 }).map((_, index) => (
          <div key={index} className="h-5 rounded-lg bg-slate-100" />
        ))}
      </div>
    </div>
  );
}
