import assert from 'node:assert/strict';
import test from 'node:test';
import { generateTripId } from '../src/utils/tripId.ts';
import { parseImportedTripsJson } from '../src/utils/tripImport.ts';
import {
  buildTripPath,
  parseTripRoute,
  toDesktopTab,
  toMobileView,
} from '../src/utils/tripRoute.ts';

const SHORT_ID_RE = /^[a-z0-9]{8}$/;

test('generateTripId produces short lowercase alphanumeric ids without trip_ prefix', () => {
  const seen = new Set();
  for (let i = 0; i < 50; i++) {
    const id = generateTripId(seen);
    assert.match(id, SHORT_ID_RE);
    assert.equal(id.startsWith('trip_'), false);
    assert.equal(seen.has(id), false);
    seen.add(id);
  }
});

test('parseTripRoute, buildTripPath, toDesktopTab, and toMobileView handle all trip routes', () => {
  assert.equal(parseTripRoute('/'), null);
  assert.equal(parseTripRoute('/invite/abc123'), null);

  assert.deepEqual(parseTripRoute('/trip/k7m2p9x4/transports'), {
    tripId: 'k7m2p9x4',
    section: 'transports',
    needsCanonicalize: false,
  });
  assert.deepEqual(parseTripRoute('/trip/k7m2p9x4/plan'), {
    tripId: 'k7m2p9x4',
    section: 'plan',
    needsCanonicalize: false,
  });
  assert.deepEqual(parseTripRoute('/trip/k7m2p9x4'), {
    tripId: 'k7m2p9x4',
    section: 'plan',
    needsCanonicalize: true,
  });
  assert.deepEqual(parseTripRoute('/trip/k7m2p9x4/unknown'), {
    tripId: 'k7m2p9x4',
    section: 'plan',
    needsCanonicalize: true,
  });
  assert.deepEqual(parseTripRoute('/trip/k7m2p9x4/transports/'), {
    tripId: 'k7m2p9x4',
    section: 'transports',
    needsCanonicalize: true,
  });
  assert.deepEqual(parseTripRoute('/trip/k7m2p9x4/transports/extra'), {
    tripId: 'k7m2p9x4',
    section: 'plan',
    needsCanonicalize: true,
  });

  assert.equal(buildTripPath('k7m2p9x4'), '/trip/k7m2p9x4/plan');
  assert.equal(buildTripPath('k7m2p9x4', 'transports'), '/trip/k7m2p9x4/transports');

  assert.equal(toDesktopTab('transports'), 'transports');
  assert.equal(toDesktopTab('map'), 'plan');
  assert.equal(toDesktopTab('pool'), 'plan');
  assert.equal(toDesktopTab('hotels'), 'bookings');

  assert.deepEqual(toMobileView('plan'), { tab: 'schedule', moreSection: null });
  assert.deepEqual(toMobileView('map'), { tab: 'map', moreSection: null });
  assert.deepEqual(toMobileView('pool'), { tab: 'pool', moreSection: null });
  assert.deepEqual(toMobileView('costs'), { tab: 'costs', moreSection: null });
  assert.deepEqual(toMobileView('transports'), { tab: 'more', moreSection: 'transports' });
  assert.deepEqual(toMobileView('bookings'), { tab: 'more', moreSection: 'bookings' });
  assert.deepEqual(toMobileView('lists'), { tab: 'more', moreSection: 'lists' });
  assert.deepEqual(toMobileView('hotels'), { tab: 'more', moreSection: 'bookings' });
});

test('parseImportedTripsJson generates short random id on collision', () => {
  const imported = parseImportedTripsJson(
    JSON.stringify({ id: 'k7m2p9x4', name: '撞车行程', places: [], days: [] }),
    new Set(['k7m2p9x4'])
  );
  assert.equal(imported.length, 1);
  assert.notEqual(imported[0].id, 'k7m2p9x4');
  assert.match(imported[0].id, SHORT_ID_RE);
});
