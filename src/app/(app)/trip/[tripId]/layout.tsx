import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { getConfiguredOAuthProviders } from '@server/betterAuth.ts';
import { requireServerSession } from '@server/nextAuth.ts';
import { sanitizeConfigForClient } from '@server/routeUtils.ts';
import {
  loadSingleTrip,
  loadStoredConfig,
  loadUserPlanPrefs,
} from '@server/storage.ts';
import { TripShell } from '@/components/trip/TripShell';
import { TripWorkspaceProvider } from '@/components/trip/TripWorkspaceContext';
import type { AmapConfig } from '@/types/trip';

export const dynamic = 'force-dynamic';

export default async function TripLayout({
  params,
  children,
}: {
  params: Promise<{ tripId: string }>;
  children: ReactNode;
}) {
  const { tripId: rawTripId } = await params;
  const tripId = decodeURIComponent(rawTripId);
  const session = await requireServerSession(`/trip/${encodeURIComponent(tripId)}/plan`);
  const user = session.user;
  const isAdmin = user.role === 'admin';

  const [loaded, storedConfig, userPlanPrefs] = await Promise.all([
    loadSingleTrip(user.id, tripId),
    loadStoredConfig(),
    loadUserPlanPrefs(user.id),
  ]);

  if (!loaded) {
    notFound();
  }

  const config = sanitizeConfigForClient(storedConfig, isAdmin, userPlanPrefs) as AmapConfig;

  return (
    <TripWorkspaceProvider
      key={tripId}
      initialTrip={loaded.trip}
      initialVersion={loaded.version}
      role={loaded.role}
      initialIsShared={loaded.isShared}
      tripsList={loaded.tripsList}
      initialUser={user}
      oauthProviders={getConfiguredOAuthProviders()}
      initialConfig={config}
    >
      <TripShell>{children}</TripShell>
    </TripWorkspaceProvider>
  );
}
