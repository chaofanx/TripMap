import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { PGlite } from '@electric-sql/pglite';
import { PrismaPGlite } from 'pglite-prisma-adapter';
import { PrismaClient } from '../server/generated/prisma/client.ts';
import { fetchJson } from '../src/services/http.ts';
import { modelTimeoutMs } from '../server/routes/types.ts';

registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.includes('/server/') && specifier.startsWith('.') && specifier.endsWith('.js')) {
      try { return next(specifier, context); } catch { return next(specifier.slice(0, -3) + '.ts', context); }
    }
    return next(specifier, context);
  },
});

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
  const req = { headers: { 'x-forwarded-for': '192.0.2.42' } };
  const take = instance => instance.checkRateLimit(req, 'login', 2, 60000);
  const results = await Promise.all([take(a), take(b), take(a)]);
  assert.equal(results.filter(r => r.allowed).length, 2);
  assert.equal(await prisma.rateLimitBucket.count(), 1);
  await prisma.rateLimitBucket.updateMany({ data: { resetAt: 0n } });
  assert.equal((await take(b)).allowed, true);
});

test('large snapshots round-trip over gzip requests and chunked JSON responses', async t => {
  const { readJsonBody, sendJson, PayloadTooLargeError } = await import('../server/routeUtils.ts');
  const server = createServer(async (req, res) => {
    try {
      const body = await readJsonBody(req);
      sendJson(res, 200, { body, encoding: req.headers['content-type'] });
    } catch (e) {
      sendJson(res, e instanceof PayloadTooLargeError ? 413 : 400, {});
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port;
  const payload = { notes: '行程'.repeat(900000) };
  const res = await fetchJson(url, { method: 'POST' }, JSON.stringify(payload));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('transfer-encoding'), 'chunked');
  const result = await res.json();
  assert.equal(result.encoding, 'application/octet-stream');
  assert.equal(result.body.notes, payload.notes);
  for (const [data, status] of [[gzipSync(Buffer.alloc(11 * 1024 * 1024)), 413], [Buffer.from('invalid'), 400]]) {
    const bad = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/gzip' }, body: data });
    assert.equal(bad.status, status);
  }
});

test('pg preserves certificate checks and AI timeouts leave deployment headroom', async t => {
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
  const config = JSON.parse(readFileSync('vercel.json', 'utf8'));
  const max = config.functions['api/index.ts'].maxDuration * 1000;
  assert.ok(modelTimeoutMs(Date.now() - 5000) <= max - 25000);
  assert.equal(modelTimeoutMs(Date.now() - max), 1);
});
