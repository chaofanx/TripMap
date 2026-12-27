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

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aK1cAAAAASUVORK5CYII=',
  'base64'
);

test('public read-only trip share sanitizes private data, gates images, projects live updates, clones cleanly, and revokes physically', async (t) => {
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
    const req = async function (path, expectedStatus, body, method = body !== undefined ? 'POST' : 'GET') {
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
    req.asset = (url, init) => fetch(origin + url, { ...init, headers: { cookie, origin, ...init?.headers } });
    return req;
  }

  // 1. Setup owner (Alice) & another user (Bob)
  const alice = makeClient();
  const { user: aliceUser } = await alice('/api/auth/setup', 200, {
    username: 'alice',
    displayName: '爱丽丝',
    password: 'password123',
    accessCode: 'setup',
  });

  const invite = await alice('/api/admin/invites', 200, {
    kind: 'invite',
    label: 'Bob',
    role: 'member',
    expiresHours: 24,
  });

  const bob = makeClient();
  await bob(`/api/auth/invite/${encodeURIComponent(invite.invite.code)}/accept`, 200, {
    username: 'bob',
    displayName: '鲍勃',
    password: 'password123',
  });

  const upload = await alice.asset('/api/upload', {
    method: 'POST', body: TINY_PNG,
    headers: { 'content-type': 'application/octet-stream', 'x-tripmap-content-type': 'image/png' },
  });
  assert.equal(upload.status, 200);
  const { url } = await upload.json();
  const staged = await alice.asset(url);
  assert.equal(staged.status, 200);
  assert.deepEqual(Buffer.from(await staged.arrayBuffer()), TINY_PNG);
  assert.equal((await bob.asset(url)).status, 404);

  // Seed a place guide photo and a private booking voucher QR code
  await prisma.uploadedFile.createMany({
    data: [
      { id: 'place_photo.png', mimeType: 'image/png', data: new Uint8Array(TINY_PNG), uploadedById: aliceUser.id },
      { id: 'booking_qr.png', mimeType: 'image/png', data: new Uint8Array(TINY_PNG), uploadedById: aliceUser.id },
    ],
  });

  const tripId = 'trip_chaoshan';
  const baseTrip = {
    id: tripId,
    name: '潮汕吃喝三日游',
    departureCity: '上海',
    outboundFlight: {
      kind: 'flight',
      flightNo: 'MU5655',
      airline: '东方航空',
      date: '2026-10-01',
      depCity: '上海',
      depAirport: '虹桥T2',
      depIata: 'SHA',
      depTime: '08:00',
      arrCity: '潮州',
      arrAirport: '揭阳潮汕',
      arrIata: 'SWA',
      arrTime: '10:15',
      durationMinutes: 135,
      seatInfo: '12A',
    },
    returnFlight: {
      kind: 'train',
      flightNo: 'G1654',
      airline: '高铁',
      date: '2026-10-03',
      depCity: '潮州',
      depAirport: '潮汕站',
      depIata: '',
      depTime: '17:00',
      arrCity: '上海',
      arrAirport: '上海虹桥',
      arrIata: '',
      arrTime: '23:00',
      durationMinutes: 360,
      seatInfo: '05车12F',
    },
    extraTransports: [
      {
        id: 'leg_1',
        kind: 'car',
        title: '包车去南澳岛',
        date: '2026-10-02',
        depLocation: '潮州',
        arrLocation: '南澳岛',
        bookingRef: 'PRIVATE-CAR-999',
        createdAt: 1000,
      },
    ],
    city: '潮州',
    cities: ['潮州', '汕头'],
    centerLng: 116.62,
    centerLat: 23.66,
    zoom: 12,
    travelersCount: 2,
    travelers: [
      { id: 'tr_1', name: '爱丽丝', color: '#4A6FA5', userId: aliceUser.id },
      { id: 'tr_2', name: '秘密同行人', color: '#B8925A' },
    ],
    startDate: '2026-10-01',
    places: [
      {
        id: 'p_1',
        name: '牌坊街',
        category: 'spot',
        priority: 'confirmed',
        lng: 116.64,
        lat: 23.66,
        address: '潮州市湘桥区太平路',
        visitMinutes: 120,
        cost: 0,
        bookingRequired: false,
        bookingNote: '',
        openingHours: '全天开放',
        notes: '傍晚逛最舒服',
        sourceUrl: 'https://example.com/guide',
        images: ['/uploads/place_photo.png'],
        createdAt: 1000,
      },
      {
        id: 'p_2',
        name: '广济桥',
        category: 'photo',
        priority: 'confirmed',
        lng: 116.65,
        lat: 23.665,
        address: '潮州市湘桥区环城东路',
        visitMinutes: 60,
        cost: 20,
        bookingRequired: true,
        bookingNote: '晚 20:00 有灯光秀',
        openingHours: '09:00-17:30',
        notes: '17:30 拆桥看一眼',
        sourceUrl: '',
        images: [],
        createdAt: 1001,
      },
    ],
    days: [
      {
        id: 'd_1',
        dayNumber: 1,
        date: '2026-10-01',
        title: '古城慢逛',
        color: '#4A6FA5',
        stops: [
          { id: 's_1', placeId: 'p_1', timeSlot: '14:00', stopMemo: '吃甘草水果' },
          { id: 's_2', placeId: 'p_2', timeSlot: '16:30' },
        ],
        segments: {
          s_1__s_2: {
            mode: 'walk',
            distanceMeters: 900,
            durationMinutes: 12,
            cost: 0,
            transportNote: '沿街步行',
          },
        },
        stayHotelId: null,
        luggageNote: '酒店前台寄存',
        dayNote: '别吃太撑',
      },
    ],
    expenses: [
      {
        id: 'exp_1',
        category: 'food',
        amount: 388,
        date: '2026-10-01',
        time: '19:00',
        note: '私人牛肉火锅账单',
        createdAt: 1002,
      },
    ],
    settlements: [
      { id: 'set_1', fromId: 'tr_2', toId: 'tr_1', amount: 194, settledAt: 1003 },
    ],
    bookings: [
      {
        id: 'bk_1',
        title: '亚朵酒店',
        category: 'hotel',
        status: 'booked',
        date: '2026-10-01',
        confirmationNo: 'SECRET-CONF-88888',
        cost: 680,
        images: ['/uploads/booking_qr.png'],
        createdAt: 1004,
      },
    ],
    checklists: [
      {
        id: 'cl_1',
        title: '私人物品',
        items: [{ id: 'cli_1', text: '身份证与处方药', done: false }],
      },
    ],
    updatedAt: 2000,
  };

  const saved = await alice('/api/state', 200, {
    changes: [{ trip: baseTrip, version: null, sortOrder: 0 }],
    removed: [],
    activeTripId: tripId,
  });
  let tripVersion = saved.versions[tripId];

  const voucher = '/uploads/booking_qr.png';
  const ownerImage = await alice.asset(voucher);
  assert.equal(ownerImage.status, 200);
  assert.match(ownerImage.headers.get('cache-control'), /no-store/);
  assert.equal((await bob.asset(voucher)).status, 404);

  // Copying a foreign URL into a new trip cannot grant private or shared access.
  const copied = await bob('/api/state', 200, {
    changes: [{ trip: { id: 'copied', places: [{ id: 'p', lng: 1, lat: 2, images: [voucher] }] },
      version: null, sortOrder: 0 }], removed: [], activeTripId: 'copied',
  });
  const copiedShare = await bob('/api/trips/copied/share', 200, { includeImages: true });
  assert.equal((await bob.asset(voucher)).status, 404);
  const copiedUrl = '/api/public/shares/' + copiedShare.share.token + '/image/booking_qr.png';
  assert.equal((await fetch(origin + copiedUrl)).status, 404);
  await bob('/api/state', 200, {
    changes: [], removed: [{ id: 'copied', version: copied.versions.copied }], activeTripId: '',
  });

  // Add Bob as a regular member on the trip; verify member cannot manage share
  const tripInvite = await alice(`/api/trips/${tripId}/invites`, 200, {
    tripRole: 'member',
    expiresHours: 24,
  });
  await bob(`/api/auth/invite/${encodeURIComponent(tripInvite.invite.code)}/accept`, 200, {});

  assert.equal((await bob.asset(voucher)).status, 200);
  const bobViewShare = await bob(`/api/trips/${tripId}/share`, 200);
  assert.equal(bobViewShare.canManage, false);
  assert.equal(bobViewShare.share, null);
  await bob(`/api/trips/${tripId}/share`, 403, { showDate: true });
  await bob(`/api/trips/${tripId}/share`, 403, undefined, 'DELETE');

  // 2. Alice enables public share with safe defaults (showDate=false, includeImages=false)
  const enabled = await alice(`/api/trips/${tripId}/share`, 200, {});
  assert.equal(enabled.ok, true);
  assert.equal(enabled.share.showDate, false);
  assert.equal(enabled.share.includeImages, false);
  const firstToken = enabled.share.token;
  assert.ok(firstToken.length >= 16);

  // GET /api/state reflects sharedTripIds
  const stateWithShare = await alice('/api/state', 200);
  assert.deepEqual(stateWithShare.savedTrips.sharedTripIds, [tripId]);

  // 3. Anonymous fetch verifies strict whitelist sanitization
  const anonRes = await fetch(`${origin}/api/public/shares/${encodeURIComponent(firstToken)}`);
  assert.equal(anonRes.status, 200);
  const anonJson = await anonRes.json();
  assert.equal(anonJson.ok, true);
  assert.equal(anonJson.trip.name, '潮汕吃喝三日游');
  assert.equal(anonJson.trip.startDate, '');
  assert.equal(anonJson.trip.days[0].date, '');
  assert.equal(anonJson.trip.places.length, 2);
  assert.deepEqual(anonJson.trip.places[0].images, []);
  assert.equal(anonJson.trip.days[0].segments.s_1__s_2.durationMinutes, 12);

  // Zero leakage of private fields
  for (const privateKey of [
    'expenses',
    'settlements',
    'bookings',
    'outboundFlight',
    'returnFlight',
    'extraTransports',
    'departureCity',
    'travelers',
    'checklists',
  ]) {
    assert.equal(anonJson.trip[privateKey], undefined, `${privateKey} must not be exposed`);
  }
  const serialized = JSON.stringify(anonJson);
  assert.equal(serialized.includes('SECRET-CONF-88888'), false);
  assert.equal(serialized.includes('MU5655'), false);
  assert.equal(serialized.includes('G1654'), false);
  assert.equal(serialized.includes('私人牛肉火锅账单'), false);
  assert.equal(serialized.includes('秘密同行人'), false);
  assert.equal(serialized.includes('booking_qr.png'), false);

  // Image proxy blocked when includeImages is false
  const imgBlocked = await fetch(
    `${origin}/api/public/shares/${encodeURIComponent(firstToken)}/image/place_photo.png`
  );
  assert.equal(imgBlocked.status, 404);

  // Direct /uploads/* remains strictly authenticated
  const directUpload = await fetch(`${origin}/uploads/place_photo.png`);
  assert.equal(directUpload.status, 401);

  // 4. Enable showDate + includeImages and verify whitelist-only image serving
  const updatedShare = await alice(`/api/trips/${tripId}/share`, 200, {
    showDate: true,
    includeImages: true,
  });
  assert.equal(updatedShare.share.token, firstToken);
  assert.equal(updatedShare.share.showDate, true);
  assert.equal(updatedShare.share.includeImages, true);

  const anonWithOpts = await (
    await fetch(`${origin}/api/public/shares/${encodeURIComponent(firstToken)}`)
  ).json();
  assert.equal(anonWithOpts.trip.startDate, '2026-10-01');
  assert.equal(anonWithOpts.trip.days[0].date, '2026-10-01');
  assert.equal(
    anonWithOpts.trip.places[0].images[0],
    `/api/public/shares/${encodeURIComponent(firstToken)}/image/place_photo.png`
  );

  // Place guide photo succeeds anonymously
  const placeImgRes = await fetch(origin + anonWithOpts.trip.places[0].images[0]);
  assert.equal(placeImgRes.status, 200);
  assert.match(placeImgRes.headers.get('cache-control'), /no-store/);
  assert.equal(placeImgRes.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await placeImgRes.arrayBuffer()), TINY_PNG);

  // Booking voucher QR image MUST return 404 even when includeImages=true
  const bookingImgRes = await fetch(
    `${origin}/api/public/shares/${encodeURIComponent(firstToken)}/image/booking_qr.png`
  );
  assert.equal(bookingImgRes.status, 404);

  // 5. Live projection: Alice edits trip name & dayNote -> public link immediately reflects changes
  const latestState = await alice('/api/state', 200);
  tripVersion = latestState.savedTrips.versions[tripId];
  const editedTrip = {
    ...latestState.savedTrips.trips.find((item) => item.id === tripId),
    name: '潮汕吃喝三日游（实时更新版）',
    days: latestState.savedTrips.trips
      .find((item) => item.id === tripId)
      .days.map((d) => ({ ...d, dayNote: '更新后的公开备注' })),
  };
  await alice('/api/state', 200, {
    changes: [{ trip: editedTrip, version: tripVersion, sortOrder: 0 }],
    removed: [],
    activeTripId: tripId,
  });

  const liveJson = await (
    await fetch(`${origin}/api/public/shares/${encodeURIComponent(firstToken)}`)
  ).json();
  assert.equal(liveJson.trip.name, '潮汕吃喝三日游（实时更新版）');
  assert.equal(liveJson.trip.days[0].dayNote, '更新后的公开备注');

  // 6. Cloning template: anonymous gets 401; logged-in Bob gets a clean copy with fresh IDs
  const anonClone = await fetch(
    `${origin}/api/shares/${encodeURIComponent(firstToken)}/clone`,
    { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '{}' }
  );
  assert.equal(anonClone.status, 401);

  const clonedRes = await bob(`/api/shares/${encodeURIComponent(firstToken)}/clone`, 200, {});
  assert.equal(clonedRes.ok, true);
  assert.notEqual(clonedRes.tripId, tripId);

  const bobState = await bob('/api/state', 200);
  const bobCloned = bobState.savedTrips.trips.find((item) => item.id === clonedRes.tripId);
  assert.ok(bobCloned);
  assert.equal(bobCloned.name, '潮汕吃喝三日游（实时更新版）');
  assert.equal(bobCloned.startDate, '');
  assert.equal(bobCloned.days[0].date, '');
  assert.deepEqual(bobCloned.places[0].images, []);
  assert.notEqual(bobCloned.places[0].id, 'p_1');
  assert.notEqual(bobCloned.days[0].id, 'd_1');
  assert.equal(bobCloned.days[0].stops[0].placeId, bobCloned.places[0].id);
  const segKeys = Object.keys(bobCloned.days[0].segments);
  assert.equal(segKeys.length, 1);
  assert.equal(
    segKeys[0],
    `${bobCloned.days[0].stops[0].id}__${bobCloned.days[0].stops[1].id}`
  );
  assert.deepEqual(bobCloned.expenses ?? [], []);
  assert.deepEqual(bobCloned.bookings ?? [], []);

  // 7. Regenerate token invalidates old link; DELETE physically removes share record
  const regen = await alice(`/api/trips/${tripId}/share`, 200, { regenerate: true });
  assert.notEqual(regen.share.token, firstToken);
  assert.equal((await fetch(`${origin}/api/public/shares/${encodeURIComponent(firstToken)}`)).status, 404);
  assert.equal((await fetch(`${origin}/api/public/shares/${encodeURIComponent(regen.share.token)}`)).status, 200);

  await alice(`/api/trips/${tripId}/share`, 200, undefined, 'DELETE');
  assert.equal((await fetch(`${origin}/api/public/shares/${encodeURIComponent(regen.share.token)}`)).status, 404);
  assert.equal(await prisma.tripShare.count({ where: { tripId } }), 0);

  assert.equal((await fetch(origin + anonWithOpts.trip.places[0].images[0])).status, 404);
  await prisma.tripMember.deleteMany({ where: { tripId } });
  assert.equal((await bob.asset(voucher)).status, 404);
  assert.equal((await alice.asset(voucher)).status, 200);
  const stateAfterDelete = await alice('/api/state', 200);
  assert.deepEqual(stateAfterDelete.savedTrips.sharedTripIds, []);
});
