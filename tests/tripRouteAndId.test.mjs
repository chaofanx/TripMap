import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { PrismaPGlite } from 'pglite-prisma-adapter';
import { PrismaClient } from '../server/generated/prisma/client.ts';
import { migrateLegacyTripIds } from '../server/migrateTripIds.ts';
import { generateTripId, isShortTripId } from '../src/utils/tripId.ts';
import { parseImportedTripsJson } from '../src/utils/tripImport.ts';
import {
  buildTripPath,
  parseTripRoute,
  toDesktopTab,
  toMobileView,
} from '../src/utils/tripRoute.ts';

test('generateTripId produces short lowercase alphanumeric ids without trip_ prefix', () => {
  const seen = new Set();
  for (let i = 0; i < 50; i++) {
    const id = generateTripId(seen);
    assert.equal(isShortTripId(id), true);
    assert.equal(id.length, 8);
    assert.equal(id.startsWith('trip_'), false);
    assert.equal(seen.has(id), false);
    seen.add(id);
  }

  assert.equal(isShortTripId('trip_1796451371437'), false);
  assert.equal(isShortTripId('trip_quanzhou_demo'), false);
  assert.equal(isShortTripId('1796451371437'), false);
  assert.equal(isShortTripId('k7m2p9x4'), true);
});

test('parseTripRoute, buildTripPath, toDesktopTab, and toMobileView handle all trip routes', () => {
  assert.equal(parseTripRoute('/'), null);
  assert.equal(parseTripRoute('/invite/abc123'), null);

  assert.deepEqual(parseTripRoute('/trip/k7m2p9x4/transports'), {
    tripId: 'k7m2p9x4',
    section: 'transports',
    needsCanonicalize: false,
  });
  assert.deepEqual(parseTripRoute('/trip/k7m2p9x4/plan'), {
    tripId: 'k7m2p9x4',
    section: 'plan',
    needsCanonicalize: false,
  });
  assert.deepEqual(parseTripRoute('/trip/k7m2p9x4'), {
    tripId: 'k7m2p9x4',
    section: 'plan',
    needsCanonicalize: true,
  });
  assert.deepEqual(parseTripRoute('/trip/k7m2p9x4/unknown'), {
    tripId: 'k7m2p9x4',
    section: 'plan',
    needsCanonicalize: true,
  });
  assert.deepEqual(parseTripRoute('/trip/k7m2p9x4/transports/'), {
    tripId: 'k7m2p9x4',
    section: 'transports',
    needsCanonicalize: true,
  });
  assert.deepEqual(parseTripRoute('/trip/k7m2p9x4/transports/extra'), {
    tripId: 'k7m2p9x4',
    section: 'plan',
    needsCanonicalize: true,
  });

  assert.equal(buildTripPath('k7m2p9x4'), '/trip/k7m2p9x4/plan');
  assert.equal(buildTripPath('k7m2p9x4', 'transports'), '/trip/k7m2p9x4/transports');

  assert.equal(toDesktopTab('transports'), 'transports');
  assert.equal(toDesktopTab('map'), 'plan');
  assert.equal(toDesktopTab('pool'), 'plan');
  assert.equal(toDesktopTab('hotels'), 'plan');

  assert.deepEqual(toMobileView('plan'), { tab: 'schedule', moreSection: null });
  assert.deepEqual(toMobileView('map'), { tab: 'map', moreSection: null });
  assert.deepEqual(toMobileView('pool'), { tab: 'pool', moreSection: null });
  assert.deepEqual(toMobileView('costs'), { tab: 'costs', moreSection: null });
  assert.deepEqual(toMobileView('transports'), { tab: 'more', moreSection: 'transports' });
  assert.deepEqual(toMobileView('bookings'), { tab: 'more', moreSection: 'bookings' });
  assert.deepEqual(toMobileView('lists'), { tab: 'more', moreSection: 'lists' });
  assert.deepEqual(toMobileView('hotels'), { tab: 'more', moreSection: 'hotels' });
});

test('parseImportedTripsJson generates short random id on collision', () => {
  const imported = parseImportedTripsJson(
    JSON.stringify({ id: 'k7m2p9x4', name: '撞车行程', places: [], days: [] }),
    new Set(['k7m2p9x4'])
  );
  assert.equal(imported.length, 1);
  assert.notEqual(imported[0].id, 'k7m2p9x4');
  assert.equal(isShortTripId(imported[0].id), true);
});

test('migrateLegacyTripIds updates legacy ids, data json, and related tables idempotently', async (t) => {
  const sql = execFileSync(
    process.execPath,
    [
      'node_modules/prisma/build/index.js',
      'migrate',
      'diff',
      '--from-empty',
      '--to-schema',
      'prisma/schema.prisma',
      '--script',
    ],
    { encoding: 'utf8' }
  );

  const db = new PGlite();
  await db.exec(sql);
  const prisma = new PrismaClient({ adapter: new PrismaPGlite(db) });
  t.after(async () => {
    await prisma.$disconnect();
    await db.close();
  });

  const owner = await prisma.user.create({
    data: {
      id: 'usr_owner',
      passkeyUserId: 'pk_owner',
      username: 'owner',
      displayName: 'Owner',
      role: 'admin',
    },
  });
  const member = await prisma.user.create({
    data: {
      id: 'usr_member',
      passkeyUserId: 'pk_member',
      username: 'member',
      displayName: 'Member',
    },
  });

  const legacyId = 'trip_1796451371437';
  const shortId = 'k7m2p9x4';
  const createdAt = new Date('2026-01-01T08:00:00.000Z');
  const updatedAt = new Date('2026-06-15T12:34:56.000Z');

  await prisma.tripRecord.create({
    data: {
      id: legacyId,
      workspaceId: owner.id,
      name: '泉州 3 天',
      city: '泉州',
      cities: ['泉州'],
      data: { id: legacyId, name: '泉州 3 天', places: [], days: [] },
      sortOrder: 0,
      createdAt,
      updatedAt,
    },
  });
  await prisma.tripRecord.create({
    data: {
      id: shortId,
      workspaceId: owner.id,
      name: '已经是短 ID',
      city: '成都',
      cities: ['成都'],
      data: { id: shortId, name: '已经是短 ID', places: [], days: [] },
      sortOrder: 1,
    },
  });
  await prisma.tripMember.create({
    data: { tripId: legacyId, userId: member.id, role: 'member' },
  });
  await prisma.inviteToken.create({
    data: {
      id: 'inv_1',
      code: 'code_legacy_trip',
      kind: 'trip',
      createdById: owner.id,
      tripId: legacyId,
      expiresAt: new Date('2027-01-01T00:00:00.000Z'),
    },
  });
  await prisma.workspaceState.create({
    data: { id: owner.id, activeTripId: legacyId },
  });

  // Dry run reports exact counts without mutating database
  const preview = await migrateLegacyTripIds(prisma, { dryRun: true });
  assert.equal(preview.dryRun, true);
  assert.equal(preview.totalTrips, 2);
  assert.equal(preview.migrated.length, 1);
  assert.equal(preview.skipped, 1);
  assert.equal(preview.migrated[0].oldId, legacyId);
  assert.equal(isShortTripId(preview.migrated[0].newId), true);
  assert.equal(preview.updatedMembers, 1);
  assert.equal(preview.updatedInvites, 1);
  assert.equal(preview.updatedWorkspaces, 1);
  assert.ok(await prisma.tripRecord.findUnique({ where: { id: legacyId } }));

  // Apply migration
  const applied = await migrateLegacyTripIds(prisma, { dryRun: false });
  assert.equal(applied.dryRun, false);
  assert.equal(applied.migrated.length, 1);
  assert.equal(applied.skipped, 1);
  assert.equal(applied.updatedMembers, 1);
  assert.equal(applied.updatedInvites, 1);
  assert.equal(applied.updatedWorkspaces, 1);

  const newId = applied.migrated[0].newId;
  assert.equal(isShortTripId(newId), true);
  assert.equal(await prisma.tripRecord.findUnique({ where: { id: legacyId } }), null);

  const migratedRow = await prisma.tripRecord.findUnique({ where: { id: newId } });
  assert.ok(migratedRow);
  assert.equal(migratedRow.data.id, newId);
  assert.equal(migratedRow.createdAt.getTime(), createdAt.getTime());
  assert.equal(migratedRow.updatedAt.getTime(), updatedAt.getTime());

  const updatedMember = await prisma.tripMember.findFirst({ where: { userId: member.id } });
  assert.equal(updatedMember?.tripId, newId);

  const updatedInvite = await prisma.inviteToken.findUnique({ where: { id: 'inv_1' } });
  assert.equal(updatedInvite?.tripId, newId);

  const updatedWs = await prisma.workspaceState.findUnique({ where: { id: owner.id } });
  assert.equal(updatedWs?.activeTripId, newId);

  // Untouched short ID record remains intact
  const untouched = await prisma.tripRecord.findUnique({ where: { id: shortId } });
  assert.ok(untouched);
  assert.equal(untouched.data.id, shortId);

  // Second run is a no-op
  const second = await migrateLegacyTripIds(prisma, { dryRun: false });
  assert.equal(second.migrated.length, 0);
  assert.equal(second.skipped, 2);
});
