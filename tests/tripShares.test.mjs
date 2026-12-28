import './helpers/registerAliases.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestDb } from './helpers/pgliteDb.mjs';
import { createInitialAdminUser, generatePasskeyUserId, generateUserId } from '../server/auth.ts';
import { createUserSession, internalEmail } from '../server/betterAuth.ts';
import { saveUploadedImage } from '../server/storage.ts';
import { cloneSharedTripForUser, isAllowedSharePlaceImage, projectPublicTrip } from '../server/tripShare.ts';
import { GET as privateUploadGet } from '../src/app/uploads/[filename]/route.ts';
import { GET as publicShareImageGet } from '../src/app/api/public/shares/[token]/image/[imageId]/route.ts';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aK1cAAAAASUVORK5CYII=',
  'base64'
);

test('public share sanitizes private data, gates images via allowlist, isolates private /uploads, clones cleanly, and revokes physically', async t => {
  const { prisma } = await createTestDb(t);
  const origin = 'http://127.0.0.1:5173';
  process.env.APP_ORIGIN = origin;
  process.env.BETTER_AUTH_URL = origin;
  process.env.BETTER_AUTH_SECRET = 'test-only-secret-used-for-isolated-tests-only';

  const owner = await createInitialAdminUser({
    username: 'owner',
    displayName: '房主',
    credentialHash: 'hash',
  });
  const strangerId = generateUserId();
  await prisma.user.create({
    data: {
      id: strangerId,
      passkeyUserId: generatePasskeyUserId(),
      username: 'stranger',
      displayName: '陌生人',
      role: 'member',
      email: internalEmail(strangerId),
    },
  });

  const placeImg = 'place_ok.png';
  const voucherImg = 'voucher_secret.png';
  await saveUploadedImage(placeImg, 'image/png', TINY_PNG, owner.id);
  await saveUploadedImage(voucherImg, 'image/png', TINY_PNG, owner.id);

  const tripId = 'trip_share_1';
  const rawTrip = {
    id: tripId,
    name: '秘密测试行',
    city: '泉州',
    startDate: '2027-05-01',
    travelersCount: 2,
    travelers: [{ id: 'tr1', name: '张三', userId: owner.id }],
    bookings: [{ id: 'b1', title: '酒店订单', confirmationNo: 'SECRET123', images: [`/uploads/${voucherImg}`] }],
    expenses: [{ id: 'e1', amount: 888, note: '私密账目' }],
    places: [{ id: 'p1', name: '开元寺', category: 'spot', lng: 118.58, lat: 24.91, images: [`/uploads/${placeImg}`] }],
    days: [{ id: 'd1', dayNumber: 1, date: '2027-05-01', title: '古城', stops: [{ id: 's1', placeId: 'p1' }], segments: {} }],
  };

  await prisma.tripRecord.create({
    data: {
      id: tripId,
      workspaceId: owner.id,
      name: rawTrip.name,
      city: rawTrip.city,
      cities: ['泉州'],
      startDate: rawTrip.startDate,
      data: rawTrip,
      uploads: { create: [{ fileId: placeImg }, { fileId: voucherImg }] },
    },
  });

  const token = 'share_tok_abc123';
  await prisma.tripShare.create({
    data: { token, tripId, createdById: owner.id, showDate: false, includeImages: true },
  });

  // Projection strips private fields and rewrites place image URLs
  const projected = projectPublicTrip(rawTrip, { token, showDate: false, includeImages: true });
  assert.equal(projected.bookings, undefined);
  assert.equal(projected.expenses, undefined);
  assert.equal(projected.travelers, undefined);
  assert.equal(projected.days[0].date, '');
  assert.deepEqual(projected.places[0].images, [`/api/public/shares/${token}/image/${placeImg}`]);

  // Image allowlist admits place image and blocks voucher image
  assert.equal(isAllowedSharePlaceImage(rawTrip, placeImg), true);
  assert.equal(isAllowedSharePlaceImage(rawTrip, voucherImg), false);

  const pubOk = await publicShareImageGet(
    new Request(`${origin}/api/public/shares/${token}/image/${placeImg}`),
    { params: Promise.resolve({ token, imageId: placeImg }) }
  );
  assert.equal(pubOk.status, 200);
  assert.equal(pubOk.headers.get('content-type'), 'image/png');

  const pubBlocked = await publicShareImageGet(
    new Request(`${origin}/api/public/shares/${token}/image/${voucherImg}`),
    { params: Promise.resolve({ token, imageId: voucherImg }) }
  );
  assert.equal(pubBlocked.status, 404);

  // Private /uploads/[filename] blocks unauthenticated and stranger requests, allows owner with no-store
  const unauthUpload = await privateUploadGet(
    new Request(`${origin}/uploads/${voucherImg}`),
    { params: Promise.resolve({ filename: voucherImg }) }
  );
  assert.equal(unauthUpload.status, 401);

  const ownerCookie = (await createUserSession(new Headers({ origin }), owner.id))
    .find(c => c.includes('session_token=')).split(';')[0];
  const strangerCookie = (await createUserSession(new Headers({ origin }), strangerId))
    .find(c => c.includes('session_token=')).split(';')[0];

  const ownerUpload = await privateUploadGet(
    new Request(`${origin}/uploads/${voucherImg}`, { headers: { cookie: ownerCookie } }),
    { params: Promise.resolve({ filename: voucherImg }) }
  );
  assert.equal(ownerUpload.status, 200);
  assert.equal(ownerUpload.headers.get('cache-control'), 'private, no-store');

  const strangerUpload = await privateUploadGet(
    new Request(`${origin}/uploads/${voucherImg}`, { headers: { cookie: strangerCookie } }),
    { params: Promise.resolve({ filename: voucherImg }) }
  );
  assert.equal(strangerUpload.status, 404);

  // Clone strips private data and creates a new trip id
  const cloned = cloneSharedTripForUser(rawTrip);
  assert.notEqual(cloned.id, tripId);
  assert.equal(cloned.bookings, undefined);
  assert.equal(cloned.expenses, undefined);

  // Revoking share physically disables public image endpoint
  await prisma.tripShare.delete({ where: { token } });
  const revoked = await publicShareImageGet(
    new Request(`${origin}/api/public/shares/${token}/image/${placeImg}`),
    { params: Promise.resolve({ token, imageId: placeImg }) }
  );
  assert.equal(revoked.status, 404);
});
