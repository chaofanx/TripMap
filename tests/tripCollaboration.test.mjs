import './helpers/registerAliases.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestDb } from './helpers/pgliteDb.mjs';
import {
  createInitialAdminUser,
  createInviteLinkRecord,
  generatePasskeyUserId,
  generateUserId,
  getValidInviteByCode,
} from '../server/auth.ts';
import { internalEmail } from '../server/betterAuth.ts';
import { listTripSummaries, loadSingleTrip } from '../server/storage.ts';
import {
  attachUserToTripTx,
  consumeInviteRecord,
  leaveTripTx,
  unbindTravelerFromTripTx,
} from '../server/tripCollaboration.ts';

test('trip collaboration isolates summaries, bridges travelers and invites, and supports unbind/leave', async t => {
  const { prisma } = await createTestDb(t);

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

  const tripId = 'trip_collab_1';
  const now = new Date();
  await prisma.tripRecord.create({
    data: {
      id: tripId,
      workspaceId: alice.id,
      name: '厦泉协作行',
      city: '厦门',
      cities: ['厦门', '泉州'],
      startDate: '2027-02-01',
      travelersCount: 2,
      data: {
        id: tripId,
        name: '厦泉协作行',
        city: '厦门',
        cities: ['厦门', '泉州'],
        startDate: '2027-02-01',
        travelersCount: 2,
        travelers: [{ id: 'trv_bob', name: '鲍勃' }],
        places: [{ id: 'p1', name: '鼓浪屿', category: 'spot', lng: 118.06, lat: 24.44 }],
        days: [{ id: 'd1', dayNumber: 1, date: '2027-02-01', title: 'D1', stops: [{ id: 's1', placeId: 'p1' }], segments: {} }],
        checklists: [{ id: 'g1', name: '证件', items: [{ id: 'i1', text: '身份证', done: true }] }],
      },
      createdAt: now,
      updatedAt: now,
    },
  });

  // Home summary returns lightweight DTO without full days/places/bookings arrays
  const aliceSummaries = await listTripSummaries(alice.id);
  assert.equal(aliceSummaries.summaries.length, 1);
  assert.equal(aliceSummaries.summaries[0].dayCount, 1);
  assert.equal(aliceSummaries.summaries[0].stopCount, 1);
  assert.equal(aliceSummaries.summaries[0].checkedCount, 1);
  assert.equal(aliceSummaries.summaries[0].totalChecklistCount, 1);
  assert.equal('days' in aliceSummaries.summaries[0], false);
  assert.equal('places' in aliceSummaries.summaries[0], false);

  // Bob cannot see Alice's trip before joining
  assert.equal((await listTripSummaries(bobId)).summaries.length, 0);
  assert.equal(await loadSingleTrip(bobId, tripId), null);

  // Create and consume trip invite attaching Bob to traveler trv_bob
  const invite = await createInviteLinkRecord({
    createdById: alice.id,
    kind: 'trip',
    tripId,
    travelerId: 'trv_bob',
    tripRole: 'member',
    maxUses: 1,
  });
  const validInvite = await getValidInviteByCode(invite.code);
  assert.ok(validInvite);

  await prisma.$transaction(async tx => {
    await consumeInviteRecord(tx, validInvite, bobId);
    await attachUserToTripTx(tx, {
      tripId,
      userId: bobId,
      displayName: '鲍勃',
      tripRole: 'member',
      travelerId: 'trv_bob',
    });
  });

  // Single-use invite is now exhausted
  assert.equal(await getValidInviteByCode(invite.code), null);

  // Bob can now see the trip summary and single trip payload
  const bobLoaded = await loadSingleTrip(bobId, tripId);
  assert.ok(bobLoaded);
  assert.equal(bobLoaded.role, 'member');
  assert.equal(bobLoaded.trip.travelers.find(x => x.id === 'trv_bob')?.userId, bobId);

  // Unbind traveler clears userId link and revokes Bob's membership
  const unbound = await prisma.$transaction(tx =>
    unbindTravelerFromTripTx(tx, { tripId, travelerId: 'trv_bob' })
  );
  assert.equal(unbound.trip.travelers.find(x => x.id === 'trv_bob')?.userId, undefined);
  assert.equal(await loadSingleTrip(bobId, tripId), null);

  // Re-attach Bob and verify leaveTripTx revokes access and clears userId link
  await prisma.$transaction(tx =>
    attachUserToTripTx(tx, {
      tripId,
      userId: bobId,
      displayName: '鲍勃',
      tripRole: 'member',
      travelerId: 'trv_bob',
    })
  );
  assert.ok(await loadSingleTrip(bobId, tripId));

  await prisma.$transaction(tx => leaveTripTx(tx, { tripId, userId: bobId }));
  assert.equal(await loadSingleTrip(bobId, tripId), null);
  const afterLeave = await loadSingleTrip(alice.id, tripId);
  assert.equal(afterLeave.trip.travelers.find(x => x.id === 'trv_bob')?.userId, undefined);
});
