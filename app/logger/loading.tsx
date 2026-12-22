export default function LoggerLoading() {
  return (
    <div className="logger-assistant-screen flex min-w-0 flex-col" role="status" aria-busy="true" aria-label="Loading the meal logger">
      <div className="logger-assistant-topbar app-screen">
        <div className="h-5 w-28 animate-pulse rounded-full bg-slate-200" />
      </div>
      <div className="logger-assistant-thread-shell app-screen animate-pulse">
        <div className="mb-4 h-[4.25rem] rounded-[16px] bg-slate-200" />
        <div className="h-12 w-56 rounded-[20px] bg-slate-200" />
      </div>
      <div className="app-chat-composer-shell">
        <div className="app-screen">
          <div className="mb-2 h-11 w-32 animate-pulse rounded-[16px] bg-slate-200" />
          <div className="h-12 animate-pulse rounded-[24px] bg-slate-200" />
        </div>
      </div>
    </div>
  );
}
