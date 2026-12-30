import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import nextConfig from '../next.config.ts';
import { filterHomeTelemetryEvent } from '../src/utils/homeTelemetry.ts';

const origin = 'https://tripmap.example.test';
const home = origin + '/';

for (const type of ['pageview', 'vital']) {
  test(`${type}: allow homepage and strip its query and fragment without mutating event`, () => {
    const url = home + '?linked=fixture#fixture';
    const event = { type, url, ...(type === 'vital' ? { route: '/' } : {}) };
    assert.deepEqual(filterHomeTelemetryEvent(event, url), { ...event, url: home });
    assert.equal(event.url, url);
    assert.deepEqual(filterHomeTelemetryEvent({ type, url: '/' }, home), { type, url: home });
  });

  for (const path of ['/s/fake-share', '/invite/fake-code', '/api/auth/callback/google', '/login', '/trip/fake-id/plan']) {
    test(`${type}: reject ${path} including delayed and stale navigation events`, () => {
      const privateUrl = origin + path + '?fixture=secret#fragment';
      assert.equal(filterHomeTelemetryEvent({ type, url: privateUrl }, privateUrl), null);
      assert.equal(filterHomeTelemetryEvent({ type, url: privateUrl }, home), null);
      assert.equal(filterHomeTelemetryEvent({ type, url: home }, privateUrl), null);
    });
  }
}

test('reject ambiguous, cross-origin, non-HTTP and unexpected route events', () => {
  for (const url of ['https://other.example.test/', '//other.example.test/', 'data:text/plain,fixture', 'https://[invalid']) {
    assert.equal(filterHomeTelemetryEvent({ url }, home), null);
  }
  assert.equal(filterHomeTelemetryEvent({ url: home, route: '/s/[token]' }, home), null);
  assert.equal(filterHomeTelemetryEvent({ url: home }, 'not an absolute URL'), null);
  assert.equal(filterHomeTelemetryEvent({ url: home }, 'file:///'), null);
});

test('root layout no longer mounts collectors; only home mounts both with filters', async () => {
  const root = readFileSync('src/app/layout.tsx', 'utf8');
  const page = readFileSync('src/app/(app)/page.tsx', 'utf8');
  const telemetry = readFileSync('src/components/home/HomeTelemetry.tsx', 'utf8');
  assert.doesNotMatch(root, /@vercel\/(?:analytics|speed-insights)|<HomeTelemetry/);
  assert.match(page, /<HomeTelemetry\s*\/>/);
  assert.match(telemetry, /<Analytics\s+beforeSend=/);
  assert.match(telemetry, /<SpeedInsights\s+beforeSend=/);
  assert.match(telemetry, /filterHomeTelemetryEvent\(event, window\.location\.href\)/);
  assert.match(telemetry, /event\.type === 'pageview'/);

  // Same-origin telemetry requests must not carry the page's token-bearing path.
  const headers = await nextConfig.headers();
  const global = headers.find(rule => rule.source === '/(.*)');
  assert.equal(global.headers.find(header => header.key === 'Referrer-Policy').value, 'strict-origin');
});
