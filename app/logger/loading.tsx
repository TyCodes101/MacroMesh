export default function LoggerLoading() {
  return (
    <div className="logger-assistant-screen flex min-w-0 flex-col" role="status" aria-busy="true" aria-label="Loading the meal logger">
      <div className="logger-assistant-topbar app-screen">
        <div className="h-5 w-28 animate-pulse rounded-full bg-slate-100" />
      </div>
      <div className="logger-assistant-thread-shell app-screen animate-pulse">
        <div className="mb-5 h-6 rounded-2xl bg-slate-100" />
        <div className="h-12 w-56 rounded-2xl bg-slate-100" />
      </div>
      <div className="app-chat-composer-shell">
        <div className="app-screen">
          <div className="mb-2 h-11 w-32 animate-pulse rounded-2xl bg-slate-100" />
          <div className="h-12 animate-pulse rounded-2xl bg-slate-100" />
        </div>
      </div>
    </div>
  );
}
