import assert from 'node:assert/strict';
import test from 'node:test';
import { generateTripId } from '../src/utils/tripId.ts';
import { parseImportedTripsJson } from '../src/utils/tripImport.ts';
import {
  isPlainLeftClick,
  MOBILE_MORE_SECTIONS,
  normalizePlanPane,
  resolveMobileTab,
  resolveTripTab,
  tripSectionHref,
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

test('resolveTripTab, normalizePlanPane, and resolveMobileTab handle all trip routes', () => {
  assert.deepEqual(MOBILE_MORE_SECTIONS, ['transports', 'bookings', 'lists']);

  assert.equal(resolveTripTab('/trip/k7m2p9x4/plan'), 'plan');
  assert.equal(resolveTripTab('/trip/k7m2p9x4/transports'), 'transports');
  assert.equal(resolveTripTab('/trip/k7m2p9x4/transports/'), 'transports');
  assert.equal(resolveTripTab('/trip/k7m2p9x4/bookings'), 'bookings');
  assert.equal(resolveTripTab('/trip/k7m2p9x4/hotels'), 'bookings');
  assert.equal(resolveTripTab('/trip/k7m2p9x4/lists'), 'lists');
  assert.equal(resolveTripTab('/trip/k7m2p9x4/costs'), 'costs');
  assert.equal(resolveTripTab('/trip/k7m2p9x4'), 'plan');
  assert.equal(resolveTripTab('/trip/k7m2p9x4/unknown'), 'plan');
  assert.equal(resolveTripTab('/'), 'plan');

  assert.equal(normalizePlanPane('map'), 'map');
  assert.equal(normalizePlanPane('pool'), 'pool');
  assert.equal(normalizePlanPane('schedule'), 'schedule');
  assert.equal(normalizePlanPane('invalid'), 'schedule');
  assert.equal(normalizePlanPane(null), 'schedule');
  assert.equal(normalizePlanPane(undefined), 'schedule');

  assert.equal(resolveMobileTab('plan', 'schedule'), 'schedule');
  assert.equal(resolveMobileTab('plan', 'map'), 'map');
  assert.equal(resolveMobileTab('plan', 'pool'), 'pool');
  assert.equal(resolveMobileTab('costs', 'schedule'), 'costs');
  assert.equal(resolveMobileTab('costs', 'map'), 'costs');
  assert.equal(resolveMobileTab('transports', 'schedule'), 'more');
  assert.equal(resolveMobileTab('bookings', 'schedule'), 'more');
  assert.equal(resolveMobileTab('lists', 'schedule'), 'more');

  assert.equal(tripSectionHref('/trip/k7m2p9x4', 'plan'), '/trip/k7m2p9x4/plan');
  assert.equal(tripSectionHref('/trip/k7m2p9x4', 'map'), '/trip/k7m2p9x4/plan?pane=map');
  assert.equal(tripSectionHref('/trip/k7m2p9x4', 'pool'), '/trip/k7m2p9x4/plan?pane=pool');
  assert.equal(tripSectionHref('/trip/k7m2p9x4', 'hotels'), '/trip/k7m2p9x4/bookings?view=hotels');
  assert.equal(tripSectionHref('/trip/k7m2p9x4', 'costs'), '/trip/k7m2p9x4/costs');
  assert.equal(tripSectionHref('/trip/k7m2p9x4', 'transports'), '/trip/k7m2p9x4/transports');

  const baseEvent = { defaultPrevented: false, button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
  assert.equal(isPlainLeftClick(baseEvent), true);
  assert.equal(isPlainLeftClick({ ...baseEvent, defaultPrevented: true }), false);
  assert.equal(isPlainLeftClick({ ...baseEvent, button: 1 }), false);
  assert.equal(isPlainLeftClick({ ...baseEvent, metaKey: true }), false);
  assert.equal(isPlainLeftClick({ ...baseEvent, ctrlKey: true }), false);
  assert.equal(isPlainLeftClick({ ...baseEvent, shiftKey: true }), false);
  assert.equal(isPlainLeftClick({ ...baseEvent, altKey: true }), false);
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
