import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createTestDb } from './helpers/pgliteDb.mjs';
import {
  startTravelogueQr,
  getTravelogueQrStatus,
  cancelTravelogueQr,
  TravelogueError,
} from '../server/services/usefulTravelogue.ts';
import {
  startTravelogueQrTrip,
  pollTravelogueQrTrip,
  cancelTravelogueQrTrip,
  getTravelogueStatus,
  linkTravelogueTrip,
  unlinkTravelogueTrip,
} from '../server/travelogueLink.ts';

const base = 'https://travelogue.example.invalid/api/v1';
const qrCode = 'q'.repeat(22);
const pollToken = 'p'.repeat(43);
const bearer = 'b'.repeat(43);
const trip = {
  id: 'qr-trip',
  name: '厦门三日游',
  privateField: 'private-memo',
  places: [{ id: 'p1', name: '鼓浪屿', lat: 24, lng: 118 }],
  days: [
    { date: '2027-01-01', stops: [{ id: 's1', placeId: 'p1' }] },
    { date: '2027-01-03', stops: [] },
  ],
};
const claim = {
  token: bearer,
  book_id: 17,
  book_title: '二维码账本',
  start_date: '2027-01-01',
  end_date: '2027-01-03',
};
const terminal = status => ({ status, link: null });
const ok = data => Response.json({ code: 0, message: 'success', data });
const error = (status, message = 'private-upstream-detail') => Response.json(
  { code: status, message, data: null }, { status },
);

function setupEnv(t) {
  const old = process.env.USEFUL_TRAVELOGUE_API_URL;
  process.env.USEFUL_TRAVELOGUE_API_URL = base;
  t.after(() => {
    if (old === undefined) delete process.env.USEFUL_TRAVELOGUE_API_URL;
    else process.env.USEFUL_TRAVELOGUE_API_URL = old;
  });
}

function started() {
  return {
    code: qrCode,
    poll_token: pollToken,
    expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
  };
}

async function setup(t) {
  setupEnv(t);
  const { db, prisma } = await createTestDb(t);
  await prisma.tripRecord.create({ data: {
    id: trip.id, name: trip.name, workspaceId: 'owner', data: trip,
  } });
  return { db, prisma };
}

function fixture(t) {
  let state = 'pending';
  let cancellation = true;
  let failure;
  let tokenRevoked = false;
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    requests.push({ url, opts, body: opts.body ? JSON.parse(opts.body) : null });
    if (failure) return failure(url, opts);
    if (url.endsWith('/qr/start')) {
      state = 'pending';
      return ok(started());
    }
    if (url.endsWith('/qr/cancel')) {
      if (cancellation) state = 'cancelled';
      return ok({ cancelled: cancellation });
    }
    if (url.endsWith('/qr/status')) return ok(state === 'linked' ? { status: 'linked', link: claim } : terminal(state));
    if (url.endsWith('/link') && opts.method === 'DELETE') {
      tokenRevoked = true;
      return ok(null);
    }
    throw new Error('Unexpected fixture URL');
  });
  return {
    requests,
    set state(value) { state = value; },
    set cancellation(value) { cancellation = value; },
    set failure(value) { failure = value; },
    get tokenRevoked() { return tokenRevoked; },
  };
}

function noSecrets(result) {
  const serialized = JSON.stringify(result);
  assert.ok(!serialized.includes(pollToken));
  assert.ok(!serialized.includes(bearer));
  assert.ok(!serialized.includes(base));
}

test('QR HTTP routes accept only specified payloads and validated envelopes without exposing transport errors', async t => {
  const fx = fixture(t);
  const start = await startTravelogueQr(base, {
    trip_id: trip.id, trip_name: trip.name, start_date: '2027-01-01', end_date: '2027-01-03',
    privateField: 'private-input',
  });
  assert.equal(start.code, qrCode);
  assert.equal(start.poll_token, pollToken);
  assert.deepEqual(fx.requests[0].body, {
    trip_id: trip.id, trip_name: trip.name, start_date: '2027-01-01', end_date: '2027-01-03',
  });
  assert.equal(fx.requests[0].opts.redirect, 'error');
  assert.deepEqual(await getTravelogueQrStatus(base, pollToken), terminal('pending'));
  assert.deepEqual(fx.requests[1].body, { poll_token: pollToken });
  assert.equal(fx.requests[1].opts.headers.authorization, undefined);
  assert.deepEqual(await cancelTravelogueQr(base, pollToken), { cancelled: true });
  assert.equal(fx.requests[2].url, base + '/integrations/tripmap/qr/cancel');
  fx.failure = () => ok({ status: 'linked', link: null });
  await assert.rejects(getTravelogueQrStatus(base, pollToken), TravelogueError);
  fx.failure = () => { throw new Error(pollToken); };
  await assert.rejects(getTravelogueQrStatus(base, pollToken),
    e => e instanceof TravelogueError && !String(e).includes(pollToken));
});

test('QR owner-only start/poll/cancel, one pending grant, restart recovery, code fallback blocked, and claim preserves private trip data', async t => {
  const { prisma } = await setup(t);
  const fx = fixture(t);
  assert.equal((await startTravelogueQrTrip('member', trip.id)).ok, false);
  const first = await startTravelogueQrTrip('owner', trip.id);
  assert.equal(first.ok, true);
  const requestId = first.status.pending.requestId;
  assert.equal(first.status.pending.code, qrCode);
  noSecrets(first);
  assert.equal((await pollTravelogueQrTrip('member', trip.id, requestId)).ok, false);
  assert.equal((await cancelTravelogueQrTrip('member', trip.id, requestId)).ok, false);
  assert.equal((await getTravelogueStatus('member', trip.id)).ok, false);
  const repeat = await startTravelogueQrTrip('owner', trip.id);
  assert.equal(repeat.status.pending.requestId, requestId);
  assert.equal(fx.requests.length, 1);
  assert.equal((await linkTravelogueTrip('owner', trip.id, 'a'.repeat(22))).ok, false);
  assert.equal(fx.requests.length, 1);
  const local = await getTravelogueStatus('owner', trip.id);
  noSecrets(local);
  assert.equal(local.status.pending.requestId, requestId);
  const waiting = await pollTravelogueQrTrip('owner', trip.id, requestId);
  assert.equal(waiting.status.pending.requestId, requestId);
  fx.failure = () => error(503);
  assert.equal((await pollTravelogueQrTrip('owner', trip.id, requestId)).ok, false);
  assert.equal(await prisma.usefulTraveloguePendingQr.count(), 1);
  fx.failure = undefined;
  fx.state = 'linked';
  const linked = await pollTravelogueQrTrip('owner', trip.id, requestId);
  assert.equal(linked.ok, true);
  assert.equal(linked.status.pending, null);
  assert.equal(linked.status.link.bookId, 17);
  noSecrets(linked);
  assert.equal(await prisma.usefulTraveloguePendingQr.count(), 0);
  assert.equal((await prisma.usefulTravelogueLink.findUnique({ where: { tripId: trip.id } })).token, bearer);
  assert.deepEqual((await prisma.tripRecord.findUnique({ where: { id: trip.id } })).data, trip);
  const oldCancel = await cancelTravelogueQrTrip('owner', trip.id, requestId);
  assert.equal(oldCancel.status.link.bookId, 17);
  assert.equal(fx.tokenRevoked, false);
});

test('cancel wins when unclaimed; a stale tab cannot cancel a replacement; claim-winning explicit cancellation revokes scoped link', async t => {
  const { prisma } = await setup(t);
  const fx = fixture(t);
  const a = (await startTravelogueQrTrip('owner', trip.id)).status.pending.requestId;
  assert.equal((await cancelTravelogueQrTrip('owner', trip.id, a)).status.pending, null);
  assert.equal(await prisma.usefulTraveloguePendingQr.count(), 0);
  const b = (await startTravelogueQrTrip('owner', trip.id)).status.pending.requestId;
  assert.notEqual(a, b);
  const count = fx.requests.length;
  const stale = await cancelTravelogueQrTrip('owner', trip.id, a);
  assert.equal(stale.status.pending.requestId, b);
  assert.equal(fx.requests.length, count);
  fx.cancellation = false;
  fx.state = 'linked';
  const raced = await cancelTravelogueQrTrip('owner', trip.id, b);
  assert.equal(raced.ok, true);
  assert.equal(raced.status.link, null);
  assert.match(raced.message, /确认的关联也已撤销/);
  noSecrets(raced);
  assert.equal(fx.tokenRevoked, true);
  assert.equal(await prisma.usefulTraveloguePendingQr.count(), 0);
});

test('expired QR is hidden locally, pending claim can be recovered by server, terminal expiry releases deletion guard', async t => {
  const { prisma } = await setup(t);
  const fx = fixture(t);
  let requestId = (await startTravelogueQrTrip('owner', trip.id)).status.pending.requestId;
  await assert.rejects(prisma.tripRecord.delete({ where: { id: trip.id } }));
  await prisma.usefulTraveloguePendingQr.update({
    where: { tripId: trip.id }, data: { expiresAt: new Date(Date.now() - 1000) },
  });
  assert.equal((await getTravelogueStatus('owner', trip.id)).status.pending.code, null);
  // An expired scannable code does not imply the already confirmed
  // server-side link is lost. Poll until the backend reports terminal state.
  fx.state = 'linked';
  const recovered = await pollTravelogueQrTrip('owner', trip.id, requestId);
  assert.equal(recovered.status.link.bookId, claim.book_id);
  assert.equal((await unlinkTravelogueTrip('owner', trip.id)).ok, true);
  requestId = (await startTravelogueQrTrip('owner', trip.id)).status.pending.requestId;
  fx.state = 'expired';
  const expired = await pollTravelogueQrTrip('owner', trip.id, requestId);
  assert.equal(expired.status.pending, null);
  assert.match(expired.message, /已过期/);
  assert.equal(await prisma.usefulTraveloguePendingQr.count(), 0);
  assert.ok(await prisma.tripRecord.delete({ where: { id: trip.id } }));
});

test('trip name/date drift cancels pending QR or revokes raced claim before releasing local state', async t => {
  const { prisma } = await setup(t);
  const fx = fixture(t);
  let requestId = (await startTravelogueQrTrip('owner', trip.id)).status.pending.requestId;
  let edited = { ...trip, name: '改名' };
  await prisma.tripRecord.update({ where: { id: trip.id }, data: { data: edited } });
  const cancelled = await pollTravelogueQrTrip('owner', trip.id, requestId);
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.status.pending, null);
  requestId = (await startTravelogueQrTrip('owner', trip.id)).status.pending.requestId;
  edited = { ...edited, days: [{ date: '2027-01-02', stops: [] }, trip.days[1]] };
  await prisma.tripRecord.update({ where: { id: trip.id }, data: { data: edited } });
  fx.cancellation = false;
  fx.state = 'linked';
  const revoked = await pollTravelogueQrTrip('owner', trip.id, requestId);
  assert.equal(revoked.ok, false);
  assert.equal(revoked.status.pending, null);
  assert.equal(fx.tokenRevoked, true);
  assert.equal(await prisma.usefulTraveloguePendingQr.count(), 0);
  assert.equal(await prisma.usefulTravelogueLink.count(), 0);
});

test('endpoint change never transmits previous poll token; only an expired pending grant can be locally forgotten', async t => {
  const { prisma } = await setup(t);
  const fx = fixture(t);
  const requestId = (await startTravelogueQrTrip('owner', trip.id)).status.pending.requestId;
  process.env.USEFUL_TRAVELOGUE_API_URL = 'https://new.example.invalid/api/v1';
  const status = await getTravelogueStatus('owner', trip.id);
  assert.equal(status.status.endpointChanged, true);
  assert.equal(status.status.pending.code, null);
  assert.equal((await pollTravelogueQrTrip('owner', trip.id, requestId)).ok, false);
  assert.equal((await cancelTravelogueQrTrip('owner', trip.id, requestId)).ok, false);
  assert.equal((await cancelTravelogueQrTrip('owner', trip.id, requestId, true)).ok, false);
  assert.equal(fx.requests.length, 1);
  await prisma.usefulTraveloguePendingQr.update({
    where: { tripId: trip.id }, data: { expiresAt: new Date(Date.now() - 1000) },
  });
  const forgotten = await cancelTravelogueQrTrip('owner', trip.id, requestId, true);
  assert.equal(forgotten.ok, true);
  assert.equal(forgotten.status.pending, null);
  assert.equal(fx.requests.length, 1);
});

test('a failed local claim commit triggers remote revoke, preserving pending when revoke itself is uncertain', async t => {
  const { db, prisma } = await setup(t);
  const fx = fixture(t);
  const requestId = (await startTravelogueQrTrip('owner', trip.id)).status.pending.requestId;
  fx.state = 'linked';
  await db.exec(`
    CREATE FUNCTION reject_link_fixture() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'synthetic link write failure'; END; $$;
    CREATE TRIGGER reject_link_fixture BEFORE INSERT ON "UsefulTravelogueLink"
    FOR EACH ROW EXECUTE FUNCTION reject_link_fixture();
  `);
  fx.failure = (url, opts) => url.endsWith('/qr/status')
    ? ok({ status: 'linked', link: claim })
    : opts.method === 'DELETE' ? error(503) : error(400);
  const uncertain = await pollTravelogueQrTrip('owner', trip.id, requestId);
  assert.equal(uncertain.ok, false);
  assert.equal(await prisma.usefulTravelogueLink.count(), 0);
  assert.equal(await prisma.usefulTraveloguePendingQr.count(), 1);
  noSecrets(uncertain);
  fx.failure = undefined;
  const failed = await pollTravelogueQrTrip('owner', trip.id, requestId);
  assert.equal(failed.ok, false);
  assert.equal(fx.tokenRevoked, true);
  assert.equal(await prisma.usefulTraveloguePendingQr.count(), 0);
  assert.equal(await prisma.usefulTravelogueLink.count(), 0);
});

test('independent QR migration retains previously stored manual links', async () => {
  const db = new PGlite();
  try {
    for (const name of ['0000_baseline', '0001_shared_limits_and_uploads', '0002_city_cover_cache', '0003_useful_travelogue_link']) {
      await db.exec(readFileSync(`prisma/migrations/${name}/migration.sql`, 'utf8'));
    }
    await db.exec(`
      INSERT INTO "TripRecord" (id, "workspaceId", name, data, "updatedAt")
        VALUES ('legacy', 'owner', 'legacy trip','{}',now());
      INSERT INTO "UsefulTravelogueLink" ("tripId", "apiBaseUrl", token, "bookId", "bookTitle", "startDate", "endDate", "updatedAt")
        VALUES ('legacy', 'https://example.invalid/api/v1', 'private-token', 3, 'original', '2027-01-01', '2027-01-03', now());
    `);
    await db.exec(readFileSync('prisma/migrations/0004_useful_travelogue_pending_qr/migration.sql', 'utf8'));
    assert.equal((await db.query('SELECT "bookTitle" FROM "UsefulTravelogueLink" WHERE "tripId"=$1', ['legacy'])).rows[0].bookTitle, 'original');
    assert.equal(Number((await db.query('SELECT count(*) FROM "UsefulTraveloguePendingQr"')).rows[0].count), 0);
  } finally {
    await db.close();
  }
});
