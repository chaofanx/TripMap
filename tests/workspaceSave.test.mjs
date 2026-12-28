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
  const { summaries: [summary], activeTripId } = await listTripSummaries('alice', '2026-12-21');
  assert.equal(activeTripId, '');
  assert.deepEqual(summary.phase, { kind: 'road', label: '行中 · 第 2 天' });
  assert.equal(summary.hasFlight, false);
  assert.equal(summary.hasTrain, true);
  assert.equal(summary.hotelCount, 1);
  assert.equal(summary.plannedDays, 1);
  assert.equal(summary.progress.length, 5);
  assert.equal(summary.progress[0].stops, 1);
  assert.equal('days' in summary, false);
});
