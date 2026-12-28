import type { TripWorkspaceTab } from '../types/trip';

export const MOBILE_MORE_SECTIONS = [
  'transports',
  'bookings',
  'lists',
] as const;

export type MobileMoreSection = (typeof MOBILE_MORE_SECTIONS)[number];
export type PlanPane = 'schedule' | 'map' | 'pool';
export type MobileTab = PlanPane | 'costs' | 'more';
export type TripNavSection = TripWorkspaceTab | 'map' | 'pool' | 'hotels';

const VALID_WORKSPACE_TABS: ReadonlySet<string> = new Set<TripWorkspaceTab>([
  'plan',
  'transports',
  'bookings',
  'lists',
  'costs',
]);

const MOBILE_MORE_SET: ReadonlySet<string> = new Set(MOBILE_MORE_SECTIONS);

export function resolveTripTab(pathname: string): TripWorkspaceTab {
  const seg = pathname.split('/').filter(Boolean)[2];
  if (seg === 'hotels') return 'bookings';
  return seg && VALID_WORKSPACE_TABS.has(seg) ? (seg as TripWorkspaceTab) : 'plan';
}

export function normalizePlanPane(raw: string | null | undefined): PlanPane {
  return raw === 'map' || raw === 'pool' ? raw : 'schedule';
}

export function resolveMobileTab(tab: TripWorkspaceTab, pane: PlanPane): MobileTab {
  if (tab === 'plan') return pane;
  if (tab === 'costs') return 'costs';
  return MOBILE_MORE_SET.has(tab) ? 'more' : 'schedule';
}

export function tripSectionHref(tripBase: string, section: TripNavSection): string {
  if (section === 'map') return `${tripBase}/plan?pane=map`;
  if (section === 'pool') return `${tripBase}/plan?pane=pool`;
  if (section === 'hotels') return `${tripBase}/bookings?view=hotels`;
  return `${tripBase}/${section}`;
}

export function navigateTripUrl(url: string, options?: { replace?: boolean }): void {
  const nextUrl = new URL(url, window.location.origin);
  const currentPath = window.location.pathname;
  if (nextUrl.pathname === currentPath && nextUrl.search === window.location.search) return;
  if (options?.replace) {
    window.history.replaceState(null, '', url);
  } else {
    window.history.pushState(null, '', url);
  }
  if (nextUrl.pathname !== currentPath) {
    window.scrollTo({ top: 0 });
  }
}

export function isPlainLeftClick(event: {
  defaultPrevented: boolean;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}): boolean {
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}
