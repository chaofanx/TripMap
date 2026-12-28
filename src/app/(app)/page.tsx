import { getConfiguredOAuthProviders } from '@server/betterAuth.ts';
import { requireServerSession } from '@server/nextAuth.ts';
import { sanitizeConfigForClient } from '@server/routeUtils.ts';
import {
  listTripSummaries,
  loadStoredConfig,
  loadUserPlanPrefs,
} from '@server/storage.ts';
import { HomeClientIsland } from '@/components/home/HomeClientIsland';
import type { AmapConfig } from '@/types/trip';

export const dynamic = 'force-dynamic';

function getBeijingToday(): string {
  const now = new Date(Date.now() + 8 * 3600 * 1000);
  return now.toISOString().slice(0, 10);
}

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ linked?: string }>;
}) {
  const params = await searchParams;
  const session = await requireServerSession('/');
  const user = session.user;
  const isAdmin = user.role === 'admin';

  const [{ summaries }, storedConfig, userPlanPrefs] = await Promise.all([
    listTripSummaries(user.id),
    loadStoredConfig(),
    loadUserPlanPrefs(user.id),
  ]);

  const sanitizedConfig = sanitizeConfigForClient(
    storedConfig,
    isAdmin,
    userPlanPrefs
  ) as AmapConfig;

  return (
    <HomeClientIsland
      summaries={summaries}
      currentUser={user}
      oauthProviders={getConfiguredOAuthProviders()}
      initialConfig={sanitizedConfig}
      today={getBeijingToday()}
      initialLinked={Boolean(params.linked)}
    />
  );
}
