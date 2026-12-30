import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createTestDb } from './helpers/pgliteDb.mjs';
import {
  buildTravelogueItinerary,
  pairTravelogue,
  resolveUsefulTravelogueApiUrl,
  revokeTravelogue,
  syncTravelogue,
  TravelogueError,
} from '../server/services/usefulTravelogue.ts';
import {
  getTravelogueStatus,
  linkTravelogueTrip,
  syncTravelogueTrip,
  unlinkTravelogueTrip,
} from '../server/travelogueLink.ts';

const base = 'https://travelogue.example.invalid/api/v1';
const code = 'a'.repeat(22);
const token = 'b'.repeat(43);
const trip = {
  id: 'trip-1',
  name: '厦门三日游',
  privateField: 'private-input',
  bookings: [{ confirmationNo: 'private-booking' }],
  expenses: [{ amount: 100 }],
  travelers: [{ name: 'private-traveler' }],
  places: [
    { id: 'p1', name: '鼓浪屿', address: '思明区', lat: 24.44, lng: 118.06, notes: 'private-memo', images: ['private-image'] },
    { id: 'p2', name: '候选', priority: 'candidate', lat: 24, lng: 118 },
    { id: 'p3', name: '曾厝垵', lat: 24.4, lng: 118.1 },
    { id: 'p4', name: '未排定', lat: 24.4, lng: 118.1 },
  ],
  days: [
    { date: '2027-01-01', dayNote: 'private-day-note', stops: [
      { id: 's1', placeId: 'p1', timeSlot: '9:30–11:00', stopMemo: 'private-stop-memo' },
      { id: 's2', placeId: 'p2' },
      { id: 's3', placeId: 'p3', timeSlot: '下午' },
      { id: 's4', placeId: 'p1', timeSlot: '19:15' },
    ] },
    { date: '2027-01-02', stops: [{ id: 's5', placeId: 'p3', timeSlot: '随时看情况' }] },
    { date: '2027-01-03', stops: [] },
  ],
};
const book = {
  token,
  book_id: 1,
  book_title: '厦门三日游账本',
  start_date: '2027-01-01',
  end_date: '2027-01-03',
};
const counts = { created: 4, updated: 0, unchanged: 0, stale: 0 };

function env(t, value = base) {
  const prior = process.env.USEFUL_TRAVELOGUE_API_URL;
  process.env.USEFUL_TRAVELOGUE_API_URL = value;
  t.after(() => {
    if (prior === undefined) delete process.env.USEFUL_TRAVELOGUE_API_URL;
    else process.env.USEFUL_TRAVELOGUE_API_URL = prior;
  });
}

const ok = data => Response.json({ code: 0, message: 'success', data });
const err = (status, message = 'upstream-private-detail') =>
  Response.json({ code: status, message, data: null }, { status });

test('itinerary sync projects only confirmed scheduled stops and preserves stop IDs/time/order/coordinates', () => {
  const projected = buildTravelogueItinerary(trip);
  assert.equal(projected.start_date, '2027-01-01');
  assert.equal(projected.end_date, '2027-01-03');
  assert.deepEqual(projected.stops.map(s => s.external_id), ['s1', 's3', 's4', 's5']);
  assert.deepEqual(projected.stops.map(s => s.sort_order), [0, 1, 2, 0]);
  assert.deepEqual(projected.stops.map(s => s.period), ['上午', '下午', '晚上', '全天']);
  assert.deepEqual(projected.stops.map(s => s.start_time), ['09:30', null, '19:15', null]);
  assert.equal(projected.stops[0].latitude, 24.44);
  assert.equal(projected.stops[0].longitude, 118.06);
  assert.equal(projected.stops[0].notes, '');
  assert.deepEqual(Object.keys(projected).sort(), ['end_date', 'start_date', 'stops', 'trip_id', 'trip_name']);
  assert.deepEqual(Object.keys(projected.stops[0]).sort(), [
    'address', 'date', 'external_id', 'latitude', 'location', 'longitude',
    'notes', 'period', 'sort_order', 'start_time',
  ]);
  assert.doesNotMatch(JSON.stringify(projected), /private-|未排定|候选/);
});

test('mapper only derives times from exact standalone values or valid complete ranges', () => {
  const source = structuredClone(trip);
  source.days[0].stops[0].timeSlot = '09：30 ～ 11：00';
  source.days[0].stops[2].timeSlot = '10:30 私密提醒';
  source.days[0].stops[3].timeSlot = '19:15-99:99';
  const projected = buildTravelogueItinerary(source);
  assert.deepEqual(projected.stops.map(s => s.start_time), ['09:30', null, null, null]);
  assert.doesNotMatch(JSON.stringify(projected), /11：00|私密提醒|99:99/);
});

test('mapper rejects invalid Gregorian dates, duplicate IDs, missing places, and too many stops before transfer', () => {
  const duplicate = structuredClone(trip);
  duplicate.days[1].stops[0].id = 's1';
  assert.throws(() => buildTravelogueItinerary(duplicate), /编号重复/);
  const badDate = structuredClone(trip);
  badDate.days[0].date = '2027-02-29';
  assert.throws(() => buildTravelogueItinerary(badDate), /日期/);
  const missing = structuredClone(trip);
  missing.days[0].stops[0].placeId = 'missing';
  assert.throws(() => buildTravelogueItinerary(missing), /不存在/);
  const excessive = structuredClone(trip);
  excessive.days[0].stops = Array.from({ length: 501 }, (_, i) => ({ id: String(i), placeId: 'p1' }));
  assert.throws(() => buildTravelogueItinerary(excessive), /500/);
});

test('only HTTPS configured API bases are allowed except non-production loopback', t => {
  env(t, base + '/');
  assert.equal(resolveUsefulTravelogueApiUrl(), base);
  for (const url of [
    'http://external.example.invalid/api/v1',
    'https://name:secret@example.invalid/api/v1',
    'https://example.invalid/api/v1?arg=foo',
    'https://example.invalid/api/v1#secret',
    'https://example.invalid/wrong',
    'https://example.invalid/api/v1/extra',
  ]) assert.equal(resolveUsefulTravelogueApiUrl(url), null);
  assert.equal(resolveUsefulTravelogueApiUrl('http://127.0.0.1:8000/api/v1'), 'http://127.0.0.1:8000/api/v1');
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    assert.equal(resolveUsefulTravelogueApiUrl('http://127.0.0.1:8000/api/v1'), null);
  } finally {
    process.env.NODE_ENV = previous;
  }
});

test('HTTP helper validates envelopes, refuses redirects, and never forwards raw upstream errors', async t => {
  const calls = [];
  const mock = t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls.push({ url, opts });
    if (calls.length === 1) return ok(book);
    if (calls.length === 2) return ok(counts);
    if (calls.length === 3) return ok(null);
    if (calls.length === 4) return err(401);
    if (calls.length === 5) return new Response('<html>unauthorized</html>', { status: 401 });
    if (calls.length === 6) throw new Error('secret: ' + token);
    return ok({ surprise: token });
  });
  const itinerary = buildTravelogueItinerary(trip);
  const linked = await pairTravelogue(base, { ...itinerary, code });
  assert.equal(linked.token, token);
  assert.deepEqual(await syncTravelogue(base, token, itinerary), counts);
  await revokeTravelogue(base, token);
  assert.deepEqual(JSON.parse(calls[0].opts.body), {
    code, trip_id: trip.id, trip_name: trip.name,
    start_date: '2027-01-01', end_date: '2027-01-03',
  });
  assert.equal(calls[0].url, base + '/integrations/tripmap/link');
  assert.equal(calls[1].url, base + '/integrations/tripmap/sync');
  assert.equal(calls[1].opts.headers.authorization, 'Bearer ' + token);
  assert.equal(calls[1].opts.redirect, 'error');
  assert.ok(calls[1].opts.signal);
  assert.equal(calls[2].opts.method, 'DELETE');
  assert.equal('start_date' in JSON.parse(calls[1].opts.body), false);
  await assert.rejects(syncTravelogue(base, token, itinerary), e =>
    e instanceof TravelogueError && e.revoked && !String(e).includes('upstream-private-detail'));
  await assert.rejects(syncTravelogue(base, token, itinerary), e => e instanceof TravelogueError && !e.revoked);
  await assert.rejects(syncTravelogue(base, token, itinerary), e => e instanceof TravelogueError && !String(e).includes(token));
  await assert.rejects(syncTravelogue(base, token, itinerary), TravelogueError);
  assert.equal(mock.mock.callCount(), 7);
});

test('owner-only link writes, idempotent sync requests, persistent status and remote revocation', async t => {
  env(t);
  const { prisma } = await createTestDb(t);
  await prisma.tripRecord.create({
    data: { id: trip.id, name: trip.name, workspaceId: 'owner', data: trip },
  });
  let nextError;
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    requests.push({ url, opts });
    if (nextError) return nextError();
    if (opts.method === 'DELETE') return ok(null);
    return url.endsWith('/sync') ? ok(counts) : ok(book);
  });
  assert.equal((await getTravelogueStatus('member', trip.id)).ok, false);
  assert.equal((await linkTravelogueTrip('member', trip.id, code)).ok, false);
  assert.equal((await syncTravelogueTrip('member', trip.id)).ok, false);
  assert.equal((await unlinkTravelogueTrip('member', trip.id)).ok, false);
  assert.equal(requests.length, 0);
  nextError = () => err(409);
  assert.equal((await linkTravelogueTrip('owner', trip.id, code)).ok, false);
  assert.equal(await prisma.usefulTravelogueLink.count(), 0);
  nextError = undefined;
  const linked = await linkTravelogueTrip('owner', trip.id, code);
  assert.equal(linked.ok, true, linked.message);
  assert.equal(linked.status.link.bookId, book.book_id);
  assert.doesNotMatch(JSON.stringify(linked), new RegExp(token + '|example.invalid'));
  assert.equal(await prisma.usefulTravelogueLink.count(), 1);
  assert.equal((await linkTravelogueTrip('owner', trip.id, code)).ok, false);
  assert.equal(requests.length, 2);
  assert.equal((await syncTravelogueTrip('owner', trip.id)).ok, true);
  assert.equal((await syncTravelogueTrip('owner', trip.id)).ok, true);
  assert.equal(requests[2].opts.body, requests[3].opts.body);
  const status = await getTravelogueStatus('owner', trip.id);
  assert.ok(status.status.link.lastSyncedAt);
  assert.doesNotMatch(JSON.stringify(status), new RegExp(token));
  const record = await prisma.tripRecord.findUnique({ where: { id: trip.id } });
  assert.deepEqual(record.data, trip);
  // Transient failure / HTML auth proxy must not erase the only scoped credential.
  nextError = () => new Response('<html>error</html>', { status: 401 });
  assert.equal((await syncTravelogueTrip('owner', trip.id)).ok, false);
  assert.equal(await prisma.usefulTravelogueLink.count(), 1);
  assert.equal((await unlinkTravelogueTrip('owner', trip.id)).ok, false);
  assert.equal(await prisma.usefulTravelogueLink.count(), 1);
  nextError = () => err(401);
  const revoked = await syncTravelogueTrip('owner', trip.id);
  assert.equal(revoked.ok, false);
  assert.equal(revoked.status.link, null);
  assert.equal(await prisma.usefulTravelogueLink.count(), 0);
  nextError = undefined;
  assert.equal((await linkTravelogueTrip('owner', trip.id, code)).ok, true);
  assert.equal((await unlinkTravelogueTrip('owner', trip.id)).ok, true);
  assert.equal(await prisma.usefulTravelogueLink.count(), 0);
});

test('date drift and server URL changes cannot forward stored credentials or cause accidental credential loss', async t => {
  env(t);
  const { prisma } = await createTestDb(t);
  await prisma.tripRecord.create({
    data: { id: trip.id, name: trip.name, workspaceId: 'owner', data: trip },
  });
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls.push({ url, opts });
    return opts.method === 'DELETE' ? ok(null) : ok(book);
  });
  assert.equal((await linkTravelogueTrip('owner', trip.id, code)).ok, true);
  const changed = structuredClone(trip);
  changed.days[2].date = '2027-01-04';
  await prisma.tripRecord.update({ where: { id: trip.id }, data: { data: changed } });
  assert.equal((await syncTravelogueTrip('owner', trip.id)).ok, false);
  assert.equal(calls.length, 1);
  process.env.USEFUL_TRAVELOGUE_API_URL = 'https://another.example.invalid/api/v1';
  assert.equal((await getTravelogueStatus('owner', trip.id)).status.endpointChanged, true);
  assert.equal((await syncTravelogueTrip('owner', trip.id)).ok, false);
  assert.equal((await unlinkTravelogueTrip('owner', trip.id)).ok, false);
  assert.equal(calls.length, 1);
  assert.equal(await prisma.usefulTravelogueLink.count(), 1);
  // A linked trip cannot accidentally be deleted and discard the token.
  await assert.rejects(prisma.tripRecord.delete({ where: { id: trip.id } }));
  assert.equal((await unlinkTravelogueTrip('owner', trip.id, true)).ok, true);
  assert.equal(calls.length, 1);
  assert.equal(await prisma.usefulTravelogueLink.count(), 0);
  assert.ok(await prisma.tripRecord.delete({ where: { id: trip.id } }));
});

test('new migration leaves existing trip data intact', async () => {
  const db = new PGlite();
  try {
    for (const name of ['0000_baseline', '0001_shared_limits_and_uploads', '0002_city_cover_cache']) {
      await db.exec(readFileSync(`prisma/migrations/${name}/migration.sql`, 'utf8'));
    }
    await db.exec(`INSERT INTO "TripRecord" (id, "workspaceId", name, data, "updatedAt")
      VALUES ('legacy', 'owner', 'legacy trip','{"private":"unchanged"}',now())`);
    await db.exec(readFileSync('prisma/migrations/0003_useful_travelogue_link/migration.sql', 'utf8'));
    assert.equal((await db.query('SELECT data FROM "TripRecord" WHERE id = $1', ['legacy'])).rows[0].data.private, 'unchanged');
    assert.equal(Number((await db.query('SELECT count(*) FROM "UsefulTravelogueLink"')).rows[0].count), 0);
  } finally {
    await db.close();
  }
});
