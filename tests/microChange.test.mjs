import './helpers/registerAliases.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestDb } from './helpers/pgliteDb.mjs';
import { createInitialAdminUser, generatePasskeyUserId, generateUserId } from '../server/auth.ts';
import { createUserSession, internalEmail } from '../server/betterAuth.ts';
import { saveMicroChange } from '../server/microChange.ts';
import { loadSingleTrip, saveSingleTrip } from '../server/storage.ts';
import { TripSync } from '../src/utils/tripSync.ts';
import { POST as saveTripPost } from '../src/app/api/trips/[tripId]/save/route.ts';

test('micro changes preserve concurrent votes, arrival times and optimistic lock 409 on single-trip save', async t => {
  const { prisma } = await createTestDb(t);
  const origin = 'http://127.0.0.1:5173';
  process.env.APP_ORIGIN = origin;
  process.env.BETTER_AUTH_URL = origin;
  process.env.BETTER_AUTH_SECRET = 'test-only-secret-used-for-isolated-tests-only';

  const alice = await createInitialAdminUser({
    username: 'alice',
    displayName: '爱丽丝',
    credentialHash: 'hash',
  });
  const bobId = generateUserId();
  await prisma.user.create({
    data: {
      id: bobId,
      passkeyUserId: generatePasskeyUserId(),
      username: 'bob',
      displayName: '鲍勃',
      role: 'member',
      email: internalEmail(bobId),
    },
  });

  const tripId = 'trip_quanzhou';
  const now = new Date();
  await prisma.tripRecord.create({
    data: {
      id: tripId,
      workspaceId: alice.id,
      name: '泉州行',
      city: '泉州',
      cities: ['泉州'],
      startDate: '2027-01-01',
      data: {
        id: tripId,
        name: '泉州行',
        city: '泉州',
        places: [{ id: 'museum', name: '博物馆', category: 'spot', lng: 118, lat: 24 }],
        days: [{ id: 'day', dayNumber: 1, date: '2027-01-01', title: 'D1', stops: [{ id: 'visit', placeId: 'museum' }], segments: {} }],
        checklists: [{ id: 'bag', name: '行李', items: [{ id: 'hat', text: '帽子', done: false }] }],
      },
      createdAt: now,
      updatedAt: now,
      members: { create: { userId: bobId, role: 'member' } },
    },
  });

  const vote = { kind: 'place_vote', tripId, placeId: 'museum', wanted: true };
  const arrival = { kind: 'stop_arrival', tripId, stopId: 'visit', arrivedAt: Date.now() };
  const toggle = { kind: 'checklist_toggle', tripId, groupId: 'bag', itemId: 'hat', done: true };

  // Missing targets fail cleanly
  assert.equal(await saveMicroChange(prisma.tripRecord, bobId, { ...vote, placeId: 'missing' }), null);
  assert.equal(await saveMicroChange(prisma.tripRecord, bobId, { ...arrival, stopId: 'missing' }), null);
  assert.equal(await saveMicroChange(prisma.tripRecord, bobId, { ...toggle, itemId: 'missing' }), null);

  // Concurrent votes from alice and bob both persist
  await Promise.all([
    saveMicroChange(prisma.tripRecord, alice.id, vote),
    saveMicroChange(prisma.tripRecord, bobId, vote),
  ]);
  const loaded = await loadSingleTrip(alice.id, tripId);
  assert.deepEqual([...loaded.trip.placeVotes.museum].sort(), [alice.id, bobId].sort());

  // Stale save via Next.js Route Handler returns 409
  const staleVersion = loaded.version - 1000;
  const aliceCookies = await createUserSession(new Headers({ origin }), alice.id);
  const aliceCookie = aliceCookies.find(v => v.includes('session_token=')).split(';')[0];

  const conflictRes = await saveTripPost(
    new Request(`${origin}/api/trips/${tripId}/save`, {
      method: 'POST',
      headers: { origin, cookie: aliceCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ trip: { ...loaded.trip, name: '冲突草稿' }, version: staleVersion }),
    }),
    { params: Promise.resolve({ tripId }) }
  );
  assert.equal(conflictRes.status, 409);

  // Fresh version succeeds
  const okRes = await saveTripPost(
    new Request(`${origin}/api/trips/${tripId}/save`, {
      method: 'POST',
      headers: { origin, cookie: aliceCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ trip: { ...loaded.trip, name: '新标题' }, version: loaded.version }),
    }),
    { params: Promise.resolve({ tripId }) }
  );
  assert.equal(okRes.status, 200);
  const okJson = await okRes.json();
  assert.ok(okJson.version >= loaded.version);

  // Direct saveSingleTrip rejects unauthorized user with 404
  const stranger = await saveSingleTrip('stranger', tripId, loaded.trip, okJson.version);
  assert.equal(stranger.ok, false);
  assert.equal(stranger.status, 404);

  // Arrival + checklist micro changes persist cleanly
  const arrived = await saveMicroChange(prisma.tripRecord, alice.id, arrival);
  assert.equal(arrived.trip.stopArrivals.visit, arrival.arrivedAt);
  const checked = await saveMicroChange(prisma.tripRecord, bobId, toggle);
  assert.equal(checked.trip.checklists[0].items[0].done, true);
});

test('CAS retries read the latest trip and stop after three retries', async () => {
  const vote = { kind: 'place_vote', tripId: 't', placeId: 'p', wanted: true };
  let reads = 0;
  const records = {
    async findFirst() {
      reads++;
      return {
        updatedAt: new Date(reads),
        data: { id: 't', places: [{ id: 'p', lng: 100, lat: 20 }], placeVotes: { p: [String(reads)] } },
      };
    },
    async updateMany({ where }) {
      assert.equal(where.updatedAt.getTime(), reads);
      return { count: reads === 4 ? 1 : 0 };
    },
  };
  const result = await saveMicroChange(records, 'alice', vote);
  assert.deepEqual(result.trip.placeVotes.p, ['4', 'alice']);
  assert.equal(result.previousVersion, 4);
  assert.equal(await saveMicroChange(records, 'bob', vote), null);
  assert.equal(reads, 8);
});

test('expense and micro responses retain all three shared fields without acknowledging route edits', () => {
  const plan = { id: 't', name: '原计划' };
  const sync = new TripSync([plan], { t: 1 });
  const remote = {
    ...plan, expenses: [{ id: 'bill' }], placeVotes: { p: ['alice'] }, stopArrivals: { s: 10 },
  };
  assert.ok(sync.acceptExpense(remote, 2, 3));
  assert.equal(sync.changes([remote]), null);
  const draft = [{ ...plan, name: '本机修改' }];
  const cloud = { ...remote, placeVotes: { p: ['bob'] }, stopArrivals: { s: 20 } };
  assert.ok(sync.reconcileExpenses(draft, [cloud], { t: 4 }));
  assert.deepEqual(sync.changes(draft).changes[0].trip, { ...cloud, name: '本机修改' });
  assert.equal(sync.acceptMicroChange({ ...cloud, name: '异地修改' }, 5, 6), false);
  assert.equal(sync.acceptMicroChange(remote, 2, 3), false);
  assert.ok(sync.matches({ t: 4 }));
});
