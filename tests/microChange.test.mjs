import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { ServerResponse } from 'node:http';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { PrismaPGlite } from 'pglite-prisma-adapter';
import { PrismaClient } from '../server/generated/prisma/client.ts';
import { saveMicroChange } from '../server/microChange.ts';
import { TripSync } from '../src/utils/tripSync.ts';

registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.includes('/server/') && specifier.startsWith('.') && specifier.endsWith('.js')) {
      try { return next(specifier, context); } catch { return next(`${specifier.slice(0, -3)}.ts`, context); }
    }
    return next(specifier, context);
  },
});

test('micro changes preserve concurrent votes, arrival times and local edits', async (t) => {
  const sql = execFileSync(process.execPath, [
    'node_modules/prisma/build/index.js',
    'migrate',
    'diff',
    '--from-empty',
    '--to-schema',
    'prisma/schema.prisma',
    '--script',
  ], { encoding: 'utf8' });

  const db = new PGlite();
  await db.exec(sql);
  const prisma = new PrismaClient({ adapter: new PrismaPGlite(db) });
  globalThis.__tripmapPrisma = prisma;

  const { handleTripMapRequest } = await import('../server/apiHandler.ts');
  t.after(async () => {
    await prisma.$disconnect();
    await db.close();
  });

  const origin = 'http://127.0.0.1';
  process.env.APP_ORIGIN = origin;
  process.env.BETTER_AUTH_URL = origin;
  process.env.APP_ACCESS_CODE = 'setup';
  process.env.BETTER_AUTH_SECRET = 'test-only-secret-used-for-isolated-tests-only';

  function makeClient() {
    let cookie = '';
    return async function req(path, expectedStatus, body, method = body !== undefined ? 'POST' : 'GET') {
      const req = {
        url: path, method, body,
        headers: { origin, cookie, host: '127.0.0.1', 'content-type': 'application/json' },
        socket: { remoteAddress: '127.0.0.1' },
      };
      const res = new ServerResponse(req);
      let data;
      res.end = chunk => { data = JSON.parse(chunk); };
      await handleTripMapRequest(req, res);
      assert.equal(res.statusCode, expectedStatus, `${method} ${path}: ${data.message || data.error || ''}`);
      const session = [res.getHeader('set-cookie')].flat().find(value => value?.includes('session_token='));
      if (session) cookie = session.split(';')[0];
      return data;
    };
  }

  const alice = makeClient();
  const { user: aliceUser } = await alice('/api/auth/setup', 200, {
    username: 'alice',
    displayName: '爱丽丝',
    password: 'password123',
    accessCode: 'setup',
  });

  const tripId = 'trip_quanzhou';
  const endpoint = '/api/trips/micro-change';
  const vote = { kind: 'place_vote', tripId, placeId: 'museum', wanted: true };
  const arrival = { kind: 'stop_arrival', tripId, stopId: 'visit', arrivedAt: Date.now() };
  const toggle = { kind: 'checklist_toggle', tripId, groupId: 'bag', itemId: 'hat', done: true };
  const fake = { placeVotes: { museum: ['fake'] }, stopArrivals: { visit: 1 } };
  const save = (trip, version, status = 200) => alice('/api/state', status, {
    changes: [{ trip, version, sortOrder: 0 }], removed: [], activeTripId: tripId,
  });
  const read = async () => (await alice('/api/state', 200)).savedTrips;
  await save({
    id: tripId,
    places: [{ id: 'museum', lng: 118, lat: 24 }],
    days: [{ id: 'day', stops: [{ id: 'visit', placeId: 'museum' }] }],
    checklists: [{ id: 'bag', items: [{ id: 'hat' }] }],
    ...fake,
  }, null);
  const created = (await read()).trips[0];
  assert.equal(created.placeVotes, undefined);
  assert.equal(created.stopArrivals, undefined);

  const { invite } = await alice(`/api/trips/${tripId}/invites`, 200, {});
  const bob = makeClient();
  const { user: bobUser } = await bob(`/api/auth/invite/${invite.code}/accept`, 200, {
    username: 'bob', displayName: '鲍勃', password: 'password123',
  });
  await makeClient()(endpoint, 401, vote);
  await bob('/api/state', 200, {
    changes: [{ trip: { ...created, id: 'private' }, version: null, sortOrder: 0 }],
    removed: [], activeTripId: 'private',
  });
  await alice(endpoint, 409, { ...vote, tripId: 'private' });
  await alice(endpoint, 400, { ...vote, userId: bobUser.id });
  await bob(endpoint, 409, { ...vote, placeId: 'missing' });
  await bob(endpoint, 409, { ...arrival, stopId: 'missing' });
  await bob(endpoint, 409, { ...toggle, itemId: 'missing' });
  await Promise.all([alice(endpoint, 200, vote), bob(endpoint, 200, vote)]);
  const both = [aliceUser.id, bobUser.id].sort();
  const concurrent = await read();
  assert.deepEqual(concurrent.trips[0].placeVotes.museum.sort(), both);
  const repeat = await alice(endpoint, 200, vote);
  assert.deepEqual(repeat.trip.placeVotes.museum.sort(), both);
  await bob(endpoint, 200, { ...vote, wanted: false });
  const cleared = await alice(endpoint, 200, { ...vote, wanted: false });
  assert.deepEqual(cleared.trip.placeVotes, {});

  const { trips, versions } = await read();
  const sync = new TripSync(trips, versions);
  const local = [{ ...trips[0], name: '本机草稿' }];
  const voted = await bob(endpoint, 200, vote);
  assert.equal(voted.previousVersion, versions[tripId]);
  assert.ok(voted.version > voted.previousVersion);
  await save(local[0], versions[tripId], 409);
  const cloud = await read();
  const refreshed = sync.reconcileExpenses(local, cloud.trips, cloud.versions);
  assert.deepEqual(refreshed.get(tripId).placeVotes.museum, [bobUser.id]);
  const [retry] = sync.changes(local).changes;
  assert.equal(retry.trip.name, '本机草稿');
  assert.deepEqual(retry.trip.placeVotes.museum, [bobUser.id]);
  const saved = await save(retry.trip, retry.version);
  sync.accept([retry.trip], saved.versions);

  const arrived = await alice(endpoint, 200, arrival);
  assert.equal(arrived.trip.stopArrivals.visit, arrival.arrivedAt);
  assert.ok(sync.acceptMicroChange(arrived.trip, arrived.previousVersion, arrived.version));
  assert.equal(sync.changes([arrived.trip]), null);
  const undo = await bob(endpoint, 200, { ...arrival, arrivedAt: null });
  assert.deepEqual(undo.trip.stopArrivals, {});
  await bob(endpoint, 200, arrival);
  const checked = await bob(endpoint, 200, toggle);
  assert.equal(checked.trip.checklists[0].items[0].done, true);
  await save({ ...checked.trip, ...fake }, checked.version);
  const stored = await read();
  assert.deepEqual(stored.trips[0].placeVotes, { museum: [bobUser.id] });
  assert.deepEqual(stored.trips[0].stopArrivals, { visit: arrival.arrivedAt });
  await save({ ...stored.trips[0], places: [], days: [] }, stored.versions[tripId]);
  const deleted = (await read()).trips[0];
  assert.deepEqual(deleted.placeVotes, {});
  assert.deepEqual(deleted.stopArrivals, {});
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
