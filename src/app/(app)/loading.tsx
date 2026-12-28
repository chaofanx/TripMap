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
            <div className="h-8 w-8 rounded-xl bg-surface-tertiary" />
            <div className="h-8 w-20 rounded-xl bg-surface-tertiary" />
            <div className="h-8 w-8 rounded-full bg-surface-tertiary" />
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6 animate-pulse">
        <div className="space-y-2.5">
          <div className="h-4 w-28 rounded-lg bg-surface-tertiary" />
          <div className="h-10 w-72 max-w-full rounded-xl bg-surface-tertiary" />
        </div>
        <div className="tripmap-card rounded-[28px] h-[320px] p-6 sm:p-7 grid lg:grid-cols-[1.45fr_1fr] gap-6">
          <div className="rounded-2xl bg-surface-tertiary h-full min-h-[180px]" />
          <div className="hidden lg:flex flex-col justify-between gap-4 py-2">
            <div className="grid grid-cols-2 gap-4">
              <div className="h-12 rounded-xl bg-surface-tertiary" />
              <div className="h-12 rounded-xl bg-surface-tertiary" />
              <div className="h-12 rounded-xl bg-surface-tertiary" />
              <div className="h-12 rounded-xl bg-surface-tertiary" />
            </div>
            <div className="h-11 rounded-full bg-surface-tertiary" />
          </div>
        </div>
        <div className="h-7 w-32 rounded-lg bg-surface-tertiary" />
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="tripmap-card h-64 rounded-3xl p-4 flex flex-col gap-3">
            <div className="h-32 rounded-2xl bg-surface-tertiary" />
            <div className="h-4 w-3/4 rounded-lg bg-surface-tertiary" />
            <div className="h-3.5 w-1/2 rounded-lg bg-surface-tertiary" />
          </div>
          <div className="tripmap-card h-64 rounded-3xl p-4 flex flex-col gap-3">
            <div className="h-32 rounded-2xl bg-surface-tertiary" />
            <div className="h-4 w-2/3 rounded-lg bg-surface-tertiary" />
            <div className="h-3.5 w-1/2 rounded-lg bg-surface-tertiary" />
          </div>
          <div className="tripmap-card h-64 rounded-3xl p-4 flex flex-col gap-3">
            <div className="h-32 rounded-2xl bg-surface-tertiary" />
            <div className="h-4 w-4/5 rounded-lg bg-surface-tertiary" />
            <div className="h-3.5 w-1/2 rounded-lg bg-surface-tertiary" />
          </div>
        </div>
      </main>
    </div>
  );
}
