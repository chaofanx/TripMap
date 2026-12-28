import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestDb } from './helpers/pgliteDb.mjs';
import { loadSingleTrip, saveSingleTrip, listTripSummaries } from '../server/storage.ts';
import { recordBookingExpenses } from '../server/expenseChange.ts';

test('booking import preserves other bookings, linked receipts and concurrent trip edits', async t => {
  const { prisma } = await createTestDb(t);
  const id = 'sample';
  const owner = 'owner';
  const bookings = [
    { id: 'a', title: '酒店', cost: 200, status: 'booked', images: ['/uploads/example.jpg'] },
    { id: 'b', cost: 50, status: 'pending' },
    { id: 'c', cost: 60, status: 'cancelled' },
  ];
  await prisma.tripRecord.create({ data: { id, name: '示例', workspaceId: owner, data: { id, name: '示例' } } });
  await prisma.uploadedFile.create({ data: { id: 'example.jpg', mimeType: 'image/jpeg', data: Buffer.from('demo'), uploadedById: owner } });
  const read = () => loadSingleTrip(owner, id);
  const { trip, version } = await read();
  const saved = await saveSingleTrip(owner, id, {
    ...trip, bookings, extraTransports: [{ id: 'rail', kind: 'train', code: 'G321' }],
  }, version);
  assert.equal(saved.ok, true);
  assert.equal(await prisma.tripUpload.count({ where: { tripId: id } }), 1);
  const stale = await saveSingleTrip(owner, id, { ...trip, bookings: [bookings[1]] }, version);
  assert.equal(stale.status, 409);
  const record = (user, v) => recordBookingExpenses(user, id, ['a', 'a', 'b', 'c'], v);
  assert.equal((await record('other', saved.version)).ok, false);
  assert.equal((await record(owner, version)).ok, false);
  const result = await record(owner, saved.version);
  assert.equal(result.ok, true);
  assert.equal((await record(owner, result.version)).ok, false);
  const loaded = await read();
  assert.equal(loaded.version, result.version);
  assert.deepEqual(loaded.trip.bookings.map(b => b.id), ['a', 'b', 'c']);
  assert.deepEqual(loaded.trip.expenses.map(e => [e.bookingId, e.amount]), [['a', 200]]);
  assert.equal(loaded.trip.extraTransports[0].code, 'G321');
  const { summaries: [summary] } = await listTripSummaries(owner);
  assert.equal(summary.hasFlight, false);
  assert.equal(summary.hasTrain, true);
  assert.equal('bookings' in summary, false);
  const removed = await saveSingleTrip(owner, id, { ...loaded.trip, bookings: [] }, loaded.version);
  assert.equal(removed.ok, true);
  assert.equal(await prisma.tripUpload.count({ where: { tripId: id } }), 0);
});

test('homepage summarizes train-only trips, current phase and progress without sending day details', async t => {
  const { prisma } = await createTestDb(t);
  const days = Array.from({ length: 6 }, (_, i) => ({
    date: `2026-12-2${i}`, dayNumber: i + 1, color: '#eee', stops: i ? [] : [{ id: 'start' }],
  }));
  await prisma.tripRecord.create({ data: {
    id: 'train', name: '高铁出行', workspaceId: 'alice',
    data: { days, outboundFlight: { flightNo: 'G321', kind: 'train' }, places: [{ category: 'hotel' }] },
  } });
  const { summaries: [summary], activeTripId, planPrefs } = await listTripSummaries('alice', '2026-12-21');
  assert.equal(activeTripId, '');
  assert.equal(planPrefs, undefined);
  assert.deepEqual(summary.phase, { kind: 'road', label: '行中 · 第 2 天' });
  assert.equal(summary.hasFlight, false);
  assert.equal(summary.hasTrain, true);
  assert.equal(summary.hotelCount, 1);
  assert.equal(summary.plannedDays, 1);
  assert.equal(summary.progress.length, 5);
  assert.equal(summary.progress[0].stops, 1);
  assert.equal('days' in summary, false);
});

test('listTripSummaries projects planPrefs, empty/malformed JSONB, checklists, flights, roles and shares', async t => {
  const { prisma } = await createTestDb(t);
  await prisma.user.createMany({
    data: [
      { id: 'owner-u', passkeyUserId: 'pk-owner', username: 'owner-u', displayName: 'Owner' },
      { id: 'member-u', passkeyUserId: 'pk-member', username: 'member-u', displayName: 'Member' },
      { id: 'admin-u', passkeyUserId: 'pk-admin', username: 'admin-u', displayName: 'Admin' },
    ],
  });
  await prisma.workspaceState.create({
    data: { id: 'owner-u', activeTripId: 'empty-trip', planPrefs: { pace: 'relaxed' } },
  });
  await prisma.tripRecord.create({
    data: {
      id: 'empty-trip',
      name: '空行程',
      workspaceId: 'owner-u',
      data: { outboundFlight: { flightNo: '', kind: 'flight' }, checklists: null, days: null, places: 'bad' },
    },
  });
  await prisma.tripRecord.create({
    data: {
      id: 'full-trip',
      name: '综合行程',
      workspaceId: 'owner-u',
      city: '成都',
      cities: ['成都', '重庆', 123, ''],
      travelersCount: 0,
      sortOrder: 1,
      data: {
        days: [
          { date: '2027-05-01', dayNumber: 1, color: '#111', stops: [{ id: 's1' }, { id: 's2' }] },
          { date: '2027-05-02', dayNumber: 2, color: '#222', stops: [] },
        ],
        places: [
          { category: 'hotel' },
          { category: 'spot' },
          { category: 'hotel' },
          'ignored',
        ],
        outboundFlight: { flightNo: 'CA123', kind: 'flight' },
        returnFlight: { flightNo: 'G100', kind: 'train' },
        extraTransports: [{ kind: 'bus' }],
        checklists: [
          {
            items: [
              { done: true },
              { done: false },
              { done: 'true' },
            ],
          },
          { items: 'bad' },
        ],
      },
    },
  });
  await prisma.tripRecord.create({
    data: {
      id: 'extra-flight-trip',
      name: '联程行程',
      workspaceId: 'owner-u',
      sortOrder: 2,
      data: {
        extraTransports: [{ kind: 'flight' }],
      },
    },
  });
  await prisma.tripMember.createMany({
    data: [
      { tripId: 'full-trip', userId: 'member-u', role: 'member' },
      { tripId: 'full-trip', userId: 'admin-u', role: 'admin' },
    ],
  });
  await prisma.tripShare.create({
    data: { tripId: 'full-trip', token: 'share-tok', createdById: 'owner-u' },
  });

  const ownerRes = await listTripSummaries('owner-u', '2027-04-30');
  assert.equal(ownerRes.activeTripId, 'empty-trip');
  assert.deepEqual(ownerRes.planPrefs, { pace: 'relaxed' });
  const byId = Object.fromEntries(ownerRes.summaries.map(s => [s.id, s]));

  assert.equal(byId['empty-trip'].dayCount, 0);
  assert.equal(byId['empty-trip'].stopCount, 0);
  assert.equal(byId['empty-trip'].placeCount, 0);
  assert.equal(byId['empty-trip'].hotelCount, 0);
  assert.equal(byId['empty-trip'].hasFlight, false);
  assert.equal(byId['empty-trip'].hasTrain, false);
  assert.equal(byId['empty-trip'].totalChecklistCount, 0);
  assert.equal(byId['empty-trip'].checkedCount, 0);
  assert.equal(byId['empty-trip'].role, 'owner');
  assert.equal(byId['empty-trip'].isShared, false);

  assert.deepEqual(byId['full-trip'].cities, ['成都', '重庆']);
  assert.equal(byId['full-trip'].dayCount, 2);
  assert.equal(byId['full-trip'].plannedDays, 1);
  assert.equal(byId['full-trip'].stopCount, 2);
  assert.equal(byId['full-trip'].startDate, '2027-05-01');
  assert.equal(byId['full-trip'].endDate, '2027-05-02');
  assert.equal(byId['full-trip'].placeCount, 4);
  assert.equal(byId['full-trip'].hotelCount, 2);
  assert.equal(byId['full-trip'].hasFlight, true);
  assert.equal(byId['full-trip'].hasTrain, true);
  assert.equal(byId['full-trip'].totalChecklistCount, 3);
  assert.equal(byId['full-trip'].checkedCount, 1);
  assert.equal(byId['full-trip'].travelersCount, 1);
  assert.equal(byId['full-trip'].isShared, true);
  assert.equal(byId['full-trip'].role, 'owner');

  assert.equal(byId['extra-flight-trip'].hasFlight, true);
  assert.equal(byId['extra-flight-trip'].hasTrain, false);

  const memberRes = await listTripSummaries('member-u', '2027-04-30');
  assert.equal(memberRes.summaries.length, 1);
  assert.equal(memberRes.summaries[0].role, 'member');
  assert.equal(memberRes.summaries[0].isShared, true);

  const adminRes = await listTripSummaries('admin-u', '2027-04-30');
  assert.equal(adminRes.summaries.length, 1);
  assert.equal(adminRes.summaries[0].role, 'admin');
});
