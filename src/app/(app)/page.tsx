import { beijingTime } from '@/utils/nextStop';
import { getConfiguredOAuthProviders } from '@server/betterAuth.ts';
import { requireServerSession } from '@server/nextAuth.ts';
import { sanitizeConfigForClient } from '@server/routeUtils.ts';
import {
  listTripSummaries,
  loadStoredConfig,
} from '@server/storage.ts';
import { HomeClientIsland } from '@/components/home/HomeClientIsland';
import { HomeTelemetry } from '@/components/home/HomeTelemetry';
import type { AmapConfig } from '@/types/trip';

export const dynamic = 'force-dynamic';

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ linked?: string }>;
}) {
  const params = await searchParams;
  const session = await requireServerSession('/');
  const user = session.user;
  const isAdmin = user.role === 'admin';

  const { today, minutes } = beijingTime(Date.now());
  const hour = Math.floor(minutes / 60);
  const greeting = hour < 6 ? '夜深了' : hour < 12 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
  const [{ summaries, activeTripId, planPrefs: userPlanPrefs }, storedConfig] = await Promise.all([
    listTripSummaries(user.id, today),
    loadStoredConfig(),
  ]);

  const sanitizedConfig = sanitizeConfigForClient(
    storedConfig,
    isAdmin,
    userPlanPrefs
  ) as AmapConfig;

  return (
    <>
      <HomeClientIsland
        summaries={summaries}
        currentUser={user}
        oauthProviders={getConfiguredOAuthProviders()}
        initialConfig={sanitizedConfig}
        activeTripId={activeTripId}
        greeting={greeting}
        initialLinked={Boolean(params.linked)}
      />
      <HomeTelemetry />
    </>
  );
}
