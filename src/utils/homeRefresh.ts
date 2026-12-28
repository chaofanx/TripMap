let homeNeedsRefresh = false;

export function markHomeNeedsRefresh() {
  homeNeedsRefresh = true;
}

export function consumeHomeNeedsRefresh(): boolean {
  const pending = homeNeedsRefresh;
  homeNeedsRefresh = false;
  return pending;
}
