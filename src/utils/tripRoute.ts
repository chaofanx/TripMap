import type { TripWorkspaceTab } from '../types/trip';

export const MOBILE_MORE_SECTIONS = [
  'transports',
  'bookings',
  'lists',
] as const;

export type MobileMoreSection = (typeof MOBILE_MORE_SECTIONS)[number];
export type MobileTab = 'schedule' | 'map' | 'pool' | 'costs' | 'more';
export type TripRouteSection = TripWorkspaceTab | 'map' | 'pool' | 'hotels';

export const DESKTOP_WORKSPACE_TABS: ReadonlySet<TripWorkspaceTab> = new Set([
  'plan',
  'transports',
  'bookings',
  'lists',
  'costs',
]);

const VALID_SECTIONS: ReadonlySet<TripRouteSection> = new Set([
  'plan',
  'transports',
  'bookings',
  'lists',
  'costs',
  'map',
  'pool',
  'hotels',
]);

const MOBILE_MORE_SET: ReadonlySet<string> = new Set(MOBILE_MORE_SECTIONS);

export interface ParsedTripRoute {
  tripId: string;
  section: TripRouteSection;
  needsCanonicalize: boolean;
}

function decodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function parseTripRoute(pathname: string): ParsedTripRoute | null {
  const clean = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  const hasTrailingSlash = clean !== pathname;

  const parts = clean.split('/').filter(Boolean);
  if (parts[0] !== 'trip' || !parts[1]) return null;

  const tripId = decodeSegment(parts[1]);
  if (parts.length === 2) {
    return {
      tripId,
      section: 'plan',
      needsCanonicalize: true,
    };
  }

  if (parts.length === 3) {
    const raw = parts[2] as TripRouteSection;
    if (VALID_SECTIONS.has(raw)) {
      return {
        tripId,
        section: raw,
        needsCanonicalize: hasTrailingSlash,
      };
    }
    return {
      tripId,
      section: 'plan',
      needsCanonicalize: true,
    };
  }

  return {
    tripId,
    section: 'plan',
    needsCanonicalize: true,
  };
}

export function toDesktopTab(section: TripRouteSection): TripWorkspaceTab {
  if (section === 'hotels') return 'bookings';
  return DESKTOP_WORKSPACE_TABS.has(section as TripWorkspaceTab)
    ? (section as TripWorkspaceTab)
    : 'plan';
}

export function toMobileView(section: TripRouteSection): {
  tab: MobileTab;
  moreSection: MobileMoreSection | null;
} {
  if (section === 'plan') return { tab: 'schedule', moreSection: null };
  if (section === 'map') return { tab: 'map', moreSection: null };
  if (section === 'pool') return { tab: 'pool', moreSection: null };
  if (section === 'costs') return { tab: 'costs', moreSection: null };
  if (section === 'hotels') return { tab: 'more', moreSection: 'bookings' };
  if (MOBILE_MORE_SET.has(section)) {
    return { tab: 'more', moreSection: section as MobileMoreSection };
  }
  return { tab: 'schedule', moreSection: null };
}

export function buildTripPath(
  tripId: string,
  section: TripRouteSection = 'plan'
): string {
  return `/trip/${encodeURIComponent(tripId)}/${section}`;
}
