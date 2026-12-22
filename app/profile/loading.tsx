export default function ProfileLoading() {
  return (
    <div className="app-page app-screen flex min-w-0 animate-pulse flex-col gap-6 py-4 md:py-8" aria-busy="true">
      <div className="h-8 w-32 rounded-lg bg-slate-100" />
      <div className="h-12 w-64 rounded-lg bg-slate-100" />
      <div className="app-section space-y-6">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="h-10 rounded-lg bg-slate-100" />
        ))}
      </div>
    </div>
  );
}
