export default function AppLoading() {
  return (
    <div className="min-h-dvh tripmap-ambient-bg" data-testid="app-loading">
      <header className="sticky top-0 z-30 border-b border-hairline/70 bg-background/80 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src="/tripmap.svg" alt="TripMap" className="w-8 h-8 rounded-xl shrink-0" />
            <div className="text-base font-extrabold tracking-tight text-foreground leading-none">
              TripMap
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 animate-pulse">
            <div className="h-8 w-8 rounded-xl bg-surface-secondary" />
            <div className="h-8 w-20 rounded-xl bg-surface-secondary" />
            <div className="h-8 w-8 rounded-full bg-surface-secondary" />
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6 animate-pulse">
        <div className="space-y-2.5">
          <div className="h-4 w-28 rounded-lg bg-surface-secondary" />
          <div className="h-10 w-72 max-w-full rounded-xl bg-surface-secondary" />
        </div>
        <div className="rounded-[28px] h-[320px] bg-surface/70 border border-hairline/70" />
        <div className="h-7 w-32 rounded-lg bg-surface-secondary" />
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="h-64 rounded-3xl bg-surface/70 border border-hairline/70" />
          <div className="h-64 rounded-3xl bg-surface/70 border border-hairline/70" />
          <div className="h-64 rounded-3xl bg-surface/70 border border-hairline/70" />
        </div>
      </main>
    </div>
  );
}
