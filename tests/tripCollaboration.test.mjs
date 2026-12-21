import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { PrismaPGlite } from 'pglite-prisma-adapter';
import { PrismaClient } from '../server/generated/prisma/client.ts';

registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.includes('/server/') && specifier.startsWith('.') && specifier.endsWith('.js')) {
      try { return next(specifier, context); } catch { return next(specifier.slice(0, -3) + '.ts', context); }
    }
    return next(specifier, context);
  },
});

test('trip collaboration bridges travelers and invites across new and existing accounts', async (t) => {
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
  const server = createServer(handleTripMapRequest);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.close();
    await prisma.$disconnect();
    await db.close();
  });

  const origin = `http://127.0.0.1:${server.address().port}`;
  process.env.APP_ORIGIN = origin;
  process.env.BETTER_AUTH_URL = origin;
  process.env.APP_ACCESS_CODE = 'setup';
  process.env.BETTER_AUTH_SECRET = 'test-only-secret-used-for-isolated-tests-only';

  function makeClient() {
    let cookie = '';
    return async function req(path, expectedStatus, body, method = body !== undefined ? 'POST' : 'GET') {
      const res = await fetch(origin + path, {
        method,
        headers: { origin, cookie, 'content-type': 'application/json' },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const data = await res.json();
      assert.equal(res.status, expectedStatus, `${method} ${path}: ${data.message || data.error || ''}`);
      const session = res.headers.getSetCookie().find((value) => value.includes('session_token='));
      if (session) cookie = session.split(';')[0];
      return data;
    };
  }

  // 1. Setup site admin (Alice) and create a trip without pre-configured travelers
  const alice = makeClient();
  const { user: aliceUser } = await alice('/api/auth/setup', 200, {
    username: 'alice',
    displayName: '爱丽丝',
    password: 'password123',
    accessCode: 'setup',
  });

  const tripId = 'trip_quanzhou';
  const savedTrip = await alice('/api/state', 200, {
    changes: [
      {
        trip: {
          id: tripId,
          name: '泉州三日游',
          city: '泉州',
          cities: ['泉州'],
          travelersCount: 2,
          places: [],
          days: [],
        },
        version: null,
        sortOrder: 0,
      },
    ],
    removed: [],
    activeTripId: tripId,
  });
  assert.ok(savedTrip.versions[tripId]);

  // 2. Alice (site admin) creates a general trip invite (multi-use + allowSignup=true)
  const { invite: generalInvite } = await alice(`/api/trips/${tripId}/invites`, 200, {});
  assert.equal(generalInvite.allowSignup, true);
  assert.equal(generalInvite.maxUses, null);
  assert.equal(generalInvite.travelerId, null);

  // New user Bob inspects & accepts the general trip invite via password registration
  const bob = makeClient();
  const generalMeta = await bob(`/api/auth/invite/${generalInvite.code}`, 200);
  assert.equal(generalMeta.kind, 'trip');
  assert.equal(generalMeta.tripId, tripId);
  assert.equal(generalMeta.tripName, '泉州三日游');
  assert.equal(generalMeta.allowSignup, true);

  const bobJoined = await bob(`/api/auth/invite/${generalInvite.code}/accept`, 200, {
    username: 'bob',
    displayName: '鲍勃',
    password: 'password123',
  });
  assert.equal(bobJoined.tripId, tripId);
  const bobUser = bobJoined.user;

  // Bob sees the shared trip with role 'member', and travelers include both Alice (auto-initialized) and Bob
  const bobState = await bob('/api/state', 200);
  assert.equal(bobState.savedTrips.roles[tripId], 'member');
  assert.equal(bobState.savedTrips.trips.length, 1);
  const bobTrip = bobState.savedTrips.trips[0];
  assert.equal(bobTrip.travelers.length, 2);
  assert.equal(bobTrip.travelers[0].userId, aliceUser.id);
  assert.equal(bobTrip.travelers[1].userId, bobUser.id);
  assert.equal(bobTrip.travelers[1].name, '鲍勃');

  // 3. Another existing user (Charlie) accepts the SAME multi-use trip invite while already logged in
  const { invite: siteInviteCharlie } = await alice('/api/admin/invites', 200, { label: '查理' });
  const charlie = makeClient();
  const { user: charlieUser } = await charlie(`/api/auth/invite/${siteInviteCharlie.code}/accept`, 200, {
    username: 'charlie',
    displayName: '查理',
    password: 'password123',
  });
  const charliePreview = await charlie(`/api/auth/invite/${generalInvite.code}`, 200);
  assert.equal(charliePreview.alreadyMember, false);

  const charlieJoin = await charlie(`/api/auth/invite/${generalInvite.code}/accept`, 200, {});
  assert.equal(charlieJoin.tripId, tripId);
  assert.equal(charlieJoin.alreadyMember, false);

  // Re-accepting same multi-use invite is idempotent (no duplicate traveler)
  const charlieRepeat = await charlie(`/api/auth/invite/${generalInvite.code}/accept`, 200, {});
  assert.equal(charlieRepeat.alreadyMember, true);

  const charlieState = await charlie('/api/state', 200);
  assert.equal(charlieState.savedTrips.trips[0].travelers.length, 3);

  // 4. Create two virtual travelers ("小王" & "小丽") on the trip
  const aliceState = await alice('/api/state', 200);
  const currentTrip = aliceState.savedTrips.trips[0];
  const currentVer = aliceState.savedTrips.versions[tripId];
  const nextTravelers = [
    ...currentTrip.travelers,
    { id: 'trv_wang', name: '小王', color: '#B8925A', note: '开车' },
    { id: 'trv_li', name: '小丽', color: '#C06C54', note: '拍照' },
  ];
  await alice('/api/state', 200, {
    changes: [
      {
        trip: { ...currentTrip, travelers: nextTravelers, travelersCount: nextTravelers.length },
        version: currentVer,
        sortOrder: 0,
      },
    ],
    removed: [],
    activeTripId: tripId,
  });

  // 4A. Create existing site member Dave, then Alice binds virtual traveler "小王" directly to Dave
  const { invite: siteInviteDave } = await alice('/api/admin/invites', 200, { label: 'Dave' });
  const dave = makeClient();
  const { user: daveUser } = await dave(`/api/auth/invite/${siteInviteDave.code}/accept`, 200, {
    username: 'dave',
    displayName: 'David Wang',
    password: 'password123',
  });

  // Regular member Bob cannot bind travelers or create invites
  await bob(`/api/trips/${tripId}/bind-traveler`, 403, { travelerId: 'trv_wang', userId: daveUser.id });
  await bob(`/api/trips/${tripId}/invites`, 403, {});

  // Alice binds "小王" to Dave -> direct effect, preserves nickname "小王"
  const bindRes = await alice(`/api/trips/${tripId}/bind-traveler`, 200, {
    travelerId: 'trv_wang',
    userId: daveUser.id,
  });
  const boundWang = bindRes.trip.travelers.find((tr) => tr.id === 'trv_wang');
  assert.equal(boundWang.userId, daveUser.id);
  assert.equal(boundWang.name, '小王');

  // Dave immediately sees the shared trip and can record an expense
  const daveState = await dave('/api/state', 200);
  assert.equal(daveState.savedTrips.trips.length, 1);
  assert.equal(daveState.savedTrips.roles[tripId], 'member');
  await dave('/api/expense', 200, {
    tripId,
    previous: null,
    expense: {
      id: 'exp_1',
      category: 'food',
      amount: 120,
      date: '2026-12-21',
      time: '12:00',
      paidBy: 'trv_wang',
      splitMode: 'equal',
      splits: [
        { travelerId: 'trv_wang', amount: 60 },
        { travelerId: bobTrip.travelers[0].id, amount: 60 },
      ],
      createdAt: Date.now(),
    },
  });

  // Dave cannot delete the shared trip
  const daveState2 = await dave('/api/state', 200);
  await dave('/api/state', 409, {
    changes: [],
    removed: [{ id: tripId, version: daveState2.savedTrips.versions[tripId] }],
    activeTripId: '',
  });

  // Dave cannot strip Alice's or Bob's userId via /api/state
  const tamperedTrip = {
    ...daveState2.savedTrips.trips[0],
    travelers: daveState2.savedTrips.trips[0].travelers.map((tr) => ({ ...tr, userId: undefined })),
  };
  await dave('/api/state', 200, {
    changes: [{ trip: tamperedTrip, version: daveState2.savedTrips.versions[tripId], sortOrder: 0 }],
    removed: [],
    activeTripId: tripId,
  });
  const afterTamper = await alice('/api/state', 200);
  assert.equal(
    afterTamper.savedTrips.trips[0].travelers.find((tr) => tr.id === 'trv_wang').userId,
    daveUser.id
  );

  // 4B. Alice generates a targeted single-use invite link for virtual traveler "小丽"
  const { invite: liInvite } = await alice(`/api/trips/${tripId}/invites`, 200, {
    travelerId: 'trv_li',
  });
  assert.equal(liInvite.maxUses, 1);
  assert.equal(liInvite.travelerId, 'trv_li');

  const eve = makeClient();
  const liMeta = await eve(`/api/auth/invite/${liInvite.code}`, 200);
  assert.equal(liMeta.travelerName, '小丽');

  const eveJoined = await eve(`/api/auth/invite/${liInvite.code}/accept`, 200, {
    username: 'eve',
    displayName: '伊芙',
    password: 'password123',
  });
  assert.equal(eveJoined.tripId, tripId);
  const eveState = await eve('/api/state', 200);
  const claimedLi = eveState.savedTrips.trips[0].travelers.find((tr) => tr.id === 'trv_li');
  assert.equal(claimedLi.userId, eveJoined.user.id);
  assert.equal(claimedLi.name, '小丽');

  // Single-use traveler invite cannot be reused
  const stranger = makeClient();
  await stranger(`/api/auth/invite/${liInvite.code}/accept`, 400, {
    username: 'stranger',
    displayName: '路人',
    password: 'password123',
  });

  // 5. Promote Bob to trip admin -> Bob (non-site-admin) creates invite with allowSignup=false (2A)
  await alice(`/api/trips/${tripId}/members/${bobUser.id}`, 200, { role: 'admin' }, 'PATCH');
  const { invite: bobInvite } = await bob(`/api/trips/${tripId}/invites`, 200, {});
  assert.equal(bobInvite.allowSignup, false);
  assert.equal(bobInvite.maxUses, null);

  // Unauthenticated signup is forbidden on Bob's link
  await stranger(`/api/auth/invite/${bobInvite.code}/accept`, 403, {
    username: 'outsider',
    displayName: '站外人',
    password: 'password123',
  });

  // Existing site member Frank can join using Bob's link
  const { invite: siteInviteFrank } = await alice('/api/admin/invites', 200, { label: 'Frank' });
  const frank = makeClient();
  await frank(`/api/auth/invite/${siteInviteFrank.code}/accept`, 200, {
    username: 'frank',
    displayName: '弗兰克',
    password: 'password123',
  });
  const frankJoin = await frank(`/api/auth/invite/${bobInvite.code}/accept`, 200, {});
  assert.equal(frankJoin.tripId, tripId);

  // 6. Lightweight member directory GET /api/members is accessible to regular members without sensitive fields
  const dir = await dave('/api/members', 200);
  assert.ok(dir.members.some((m) => m.username === 'alice'));
  assert.equal('hasPassword' in dir.members[0], false);
  assert.equal('passkeyCount' in dir.members[0], false);

  // 7. Unbind Dave & Eve leaves shared trip -> both lose trip access while travelers & expenses remain intact
  const unbindRes = await bob(`/api/trips/${tripId}/unbind-traveler`, 200, { travelerId: 'trv_wang' });
  assert.equal(unbindRes.trip.travelers.find((tr) => tr.id === 'trv_wang').userId, undefined);
  assert.equal((await dave('/api/state', 200)).savedTrips, null);

  await eve(`/api/trips/${tripId}/leave`, 200, {});
  assert.equal((await eve('/api/state', 200)).savedTrips, null);
  await alice(`/api/trips/${tripId}/leave`, 400, {});

  const finalAlice = await alice('/api/state', 200);
  const finalTrip = finalAlice.savedTrips.trips[0];
  assert.equal(finalTrip.expenses.length, 1);
  assert.equal(finalTrip.travelers.find((tr) => tr.id === 'trv_li').userId, undefined);
  assert.equal(finalTrip.travelers.find((tr) => tr.id === 'trv_wang').name, '小王');
  assert.equal(finalTrip.travelers.find((tr) => tr.id === 'trv_li').name, '小丽');
});
