'use client';

import { Analytics } from '@vercel/analytics/next';
import { SpeedInsights } from '@vercel/speed-insights/next';
import { filterHomeTelemetryEvent } from '@/utils/homeTelemetry';

function beforeSend<T extends { url: string; route?: string }>(event: T): T | null {
  return filterHomeTelemetryEvent(event, window.location.href);
}

// Mount only on the authenticated homepage, never on share or invite entry pages.
export function HomeTelemetry() {
  return (
    <>
      <Analytics beforeSend={event => event.type === 'pageview' ? beforeSend(event) : null} />
      <SpeedInsights beforeSend={beforeSend} />
    </>
  );
}
