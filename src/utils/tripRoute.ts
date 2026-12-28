import type { TripWorkspaceTab } from '../types/trip';

export const MOBILE_MORE_SECTIONS = [
  'transports',
  'bookings',
  'lists',
] as const;

export type MobileMoreSection = (typeof MOBILE_MORE_SECTIONS)[number];
export type PlanPane = 'schedule' | 'map' | 'pool';
export type MobileTab = PlanPane | 'costs' | 'more';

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
