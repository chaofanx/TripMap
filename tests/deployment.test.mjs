import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { PGlite } from '@electric-sql/pglite';
import { PrismaPGlite } from 'pglite-prisma-adapter';
import { PrismaClient } from '../server/generated/prisma/client.ts';
import { modelTimeoutMs, PayloadTooLargeError, readRequestJson, sanitizeConfigForClient } from '../server/routeUtils.ts';

test('migrations preserve existing uploads and counters are shared across instances', async t => {
  const db = new PGlite();
  const sql = name => readFileSync('prisma/migrations/' + name + '/migration.sql', 'utf8');
  await db.exec(sql('0000_baseline'));
  await db.exec(`
    INSERT INTO "UploadedFile" (id, "uploadedById", "mimeType", data) VALUES
      ('place.png','owner','image/png','a'), ('other.png','other','image/png','b'),
      ('voucher.png','owner','image/png','c'), ('legacy.png',NULL,'image/png','d');
    INSERT INTO "TripRecord" (id, "workspaceId", name, data, "updatedAt") VALUES
      ('trip','owner','name','{"places":[{"images":["/uploads/place.png","/uploads/other.png"]}],
        "bookings":[{"images":["/uploads/voucher.png","/uploads/legacy.png"]}]}',now());
  `);
  await db.exec(sql('0001_shared_limits_and_uploads'));
  const prisma = new PrismaClient({ adapter: new PrismaPGlite(db) });
  globalThis.__tripmapPrisma = prisma;
  t.after(async () => {
    delete globalThis.__tripmapPrisma;
    await prisma.$disconnect();
    await db.close();
  });
  assert.deepEqual((await prisma.tripUpload.findMany()).map(link => link.fileId).sort(),
    ['legacy.png', 'place.png', 'voucher.png']);
  const a = await import('../server/rateLimit.ts?instance=a');
  const b = await import('../server/rateLimit.ts?instance=b');
  const hdrs = new Headers({ 'x-forwarded-for': '192.0.2.42' });
  const take = instance => instance.checkRateLimit(hdrs, 'login', 2, 60000);
  const results = await Promise.all([take(a), take(b), take(a)]);
  assert.equal(results.filter(r => r.allowed).length, 2);
  assert.equal(await prisma.rateLimitBucket.count(), 1);
  await prisma.rateLimitBucket.updateMany({ data: { resetAt: 0n } });
  assert.equal((await take(b)).allowed, true);
});

test('large gzip JSON payloads round-trip through readRequestJson with size guards', async () => {
  const payload = { notes: '行程'.repeat(900000) };
  const packed = gzipSync(Buffer.from(JSON.stringify(payload)));
  const okReq = new Request('http://127.0.0.1/api/trips/t/save', {
    method: 'POST',
    headers: {
      'content-type': 'application/octet-stream',
      'x-tripmap-content-type': 'application/gzip',
    },
    body: packed,
  });
  const parsed = await readRequestJson(okReq);
  assert.equal(parsed.notes, payload.notes);

  const oversizedReq = new Request('http://127.0.0.1/api/trips/t/save', {
    method: 'POST',
    headers: { 'content-type': 'application/gzip' },
    body: gzipSync(Buffer.alloc(11 * 1024 * 1024)),
  });
  await assert.rejects(() => readRequestJson(oversizedReq), PayloadTooLargeError);

  const invalidReq = new Request('http://127.0.0.1/api/trips/t/save', {
    method: 'POST',
    headers: { 'content-type': 'application/gzip' },
    body: Buffer.from('invalid'),
  });
  await assert.rejects(() => readRequestJson(invalidReq), SyntaxError);
});

test('sanitizeConfigForClient never sends server-side API keys back even to admins', () => {
  const cfg = {
    amapWebServiceKey: 'ws_secret_1234',
    amapJsKey: 'js_public_key',
    amapSecurityCode: 'js_sec_code',
    airlabsApiKey: 'air_secret_5678',
    aviationstackKey: 'av_secret_9012',
    llmBaseUrl: 'https://api.openai.com/v1',
    llmApiKey: 'sk_secret_abcd',
    llmModel: 'gpt-4o',
    unsplashAccessKey: 'un_secret_efgh',
  };
  const adminOut = sanitizeConfigForClient(cfg, true);
  assert.equal(adminOut.amapWebServiceKey, '');
  assert.equal(adminOut.amapWebServiceConfigured, true);
  assert.equal(adminOut.amapWebServiceKeyHint, '••••1234');
  assert.equal(adminOut.airlabsApiKey, '');
  assert.equal(adminOut.airlabsApiKeyConfigured, true);
  assert.equal(adminOut.airlabsApiKeyHint, '••••5678');
  assert.equal(adminOut.aviationstackKey, '');
  assert.equal(adminOut.aviationstackKeyConfigured, true);
  assert.equal(adminOut.aviationstackKeyHint, '••••9012');
  assert.equal(adminOut.llmApiKeyConfigured, true);
  assert.equal(adminOut.llmApiKeyHint, '••••abcd');
  assert.equal('llmApiKey' in adminOut, false);
  assert.equal(adminOut.unsplashAccessKey, '');
  assert.equal(adminOut.unsplashConfigured, true);
  assert.equal(adminOut.unsplashAccessKeyHint, '••••efgh');
  assert.equal(adminOut.amapJsKey, 'js_public_key');
  assert.equal(adminOut.amapSecurityCode, 'js_sec_code');

  const memberOut = sanitizeConfigForClient(cfg, false);
  assert.equal(memberOut.amapWebServiceKey, '');
  assert.equal(memberOut.llmBaseUrl, 'shared');
  assert.equal(memberOut.sharedByAdmin, true);
});

test('pg preserves certificate checks, Next config disables source maps, and AI timeouts leave headroom', async t => {
  const { resolvePostgresUrl } = await import('../server/prismaClient.ts');
  process.env.DATABASE_URL_POOLED = 'postgres://example.invalid/db?sslmode=require&pool=true';
  process.env.VERCEL = '1';
  t.after(() => {
    delete process.env.DATABASE_URL_POOLED;
    delete process.env.VERCEL;
  });
  const parsed = new URL(resolvePostgresUrl());
  assert.equal(parsed.searchParams.get('sslmode'), 'verify-full');
  assert.equal(parsed.searchParams.get('pool'), 'true');
  const nextCfg = readFileSync('next.config.ts', 'utf8');
  assert.match(nextCfg, /productionBrowserSourceMaps:\s*false/);
  assert.match(nextCfg, /X-Robots-Tag/);
  const chatRoute = readFileSync('src/app/api/assistant/chat/route.ts', 'utf8');
  const match = chatRoute.match(/export const maxDuration\s*=\s*(\d+)/);
  assert.ok(match, 'assistant route must export maxDuration');
  const max = Number(match[1]) * 1000;
  assert.ok(modelTimeoutMs(Date.now() - 5000) <= max - 25000);
  assert.equal(modelTimeoutMs(Date.now() - max), 1);
});
