import { ShieldCheck } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getServerSession } from '@server/nextAuth.ts';
import { getPrisma } from '@server/prismaClient.ts';
import { loadStoredConfig } from '@server/storage.ts';
import { projectPublicTrip } from '@server/tripShare.ts';
import { PublicShareInteractive } from '@/components/share/PublicShareInteractive';
import { formatTripCitiesLabel, getTripCities } from '@/utils/geo';

export const dynamic = 'force-dynamic';

async function loadPublicShare(rawToken: string) {
  let token: string;
  try {
    token = decodeURIComponent(rawToken);
  } catch {
    return null;
  }
  const share = await getPrisma().tripShare.findUnique({
    where: { token },
    include: { trip: true },
  });
  if (!share?.trip) return null;
  const trip = projectPublicTrip(share.trip.data, {
    token: share.token,
    showDate: share.showDate,
    includeImages: share.includeImages,
  });
  return { share, trip };
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<Metadata> {
  const { token } = await params;
  const loaded = await loadPublicShare(token);
  if (!loaded) {
    return { title: '分享链接不存在 · TripMap', robots: { index: false, follow: false } };
  }
  const cities = getTripCities(loaded.trip);
  const cityLabel = formatTripCitiesLabel(cities);
  const title = `${loaded.trip.name} · ${loaded.trip.days.length}天攻略`;
  const description = cityLabel
    ? `${cityLabel} ${loaded.trip.days.length} 天脱敏只读行程分享（TripMap）`
    : `${loaded.trip.days.length} 天脱敏只读行程分享（TripMap）`;
  return {
    title: `${title} · TripMap`,
    description,
    robots: { index: false, follow: false },
    openGraph: {
      title,
      description,
      type: 'article',
    },
  };
}

export default async function PublicSharePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const [loaded, session, storedCfg] = await Promise.all([
    loadPublicShare(token),
    getServerSession(),
    loadStoredConfig(),
  ]);

  if (!loaded) {
    notFound();
  }

  const cities = getTripCities(loaded.trip);
  const cityLabel = formatTripCitiesLabel(cities);

  return (
    <div className="min-h-dvh tripmap-ambient-bg pb-12">
      <header className="border-b border-hairline/70 bg-background/80 backdrop-blur-md">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img src="/tripmap.svg" alt="TripMap" className="w-8 h-8 rounded-xl shrink-0" />
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-extrabold text-foreground truncate">
                {loaded.trip.name}
              </h1>
              <p className="text-xs text-muted flex flex-wrap items-center gap-2 mt-0.5">
                {cityLabel && <span>{cityLabel}</span>}
                <span>{loaded.trip.days.length} 天 · {loaded.trip.places.length} 个地点</span>
                <span className="inline-flex items-center gap-1 text-success-soft-foreground">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  脱敏只读分享
                </span>
              </p>
            </div>
          </div>

          <Link
            href={session ? '/' : '/login'}
            className="text-xs font-semibold text-accent hover:text-accent-hover shrink-0"
          >
            {session ? '返回我的 TripMap' : '登录 TripMap'}
          </Link>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 pt-5">
        <PublicShareInteractive
          token={loaded.share.token}
          trip={loaded.trip}
          isAuthenticated={Boolean(session)}
          showDate={loaded.share.showDate}
          amapJsKey={storedCfg.amapJsKey || ''}
          amapSecurityCode={storedCfg.amapSecurityCode || ''}
        />
      </main>
    </div>
  );
}
