// Run pnpm build first. Uses local HTTPS fixture, isolated in-memory database.
// Requires openssl and the installed Chrome channel (or CHROMIUM_EXECUTABLE).
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { hashPassword } from 'better-auth/crypto';
import { chromium } from 'playwright';
import { createInitialAdminUser } from '../../server/auth.ts';
import { createSampleQuanzhouTrip } from '../../src/data/sampleTrip.ts';
import { createTestDb } from '../helpers/pgliteDb.mjs';

const origin = 'http://127.0.0.1:5189';
const code = 'a'.repeat(22);
const token = 'b'.repeat(43);
const qrCode = 'q'.repeat(22);
const pollToken = 'p'.repeat(43);
const qrBearer = 'r'.repeat(43);

test('owner links by code and QR, syncs, closes/reopens and revokes on desktop/mobile with local HTTPS fixture', async t => {
  const { db, prisma } = await createTestDb(t);
  const password = crypto.randomUUID();
  const owner = await createInitialAdminUser({
    username: 'tester', displayName: '旅客', credentialHash: await hashPassword(password),
  });
  const trip = createSampleQuanzhouTrip();
  trip.id = 'integration-fixture';
  trip.name = '泉州测试行程';
  trip.days.forEach((day, i) => {
    day.date = `2027-01-${String(i + 1).padStart(2, '0')}`;
  });
  trip.startDate = trip.days[0].date;
  await prisma.tripRecord.create({
    data: { id: trip.id, workspaceId: owner.id, name: trip.name, city: trip.city, data: trip },
  });

  const certDir = await mkdtemp(join(tmpdir(), 'travelogue-e2e-'));
  const cert = join(certDir, 'cert.pem');
  const key = join(certDir, 'key.pem');
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1',
    '-keyout', key, '-out', cert,
  ], { stdio: 'ignore' });

  const requests = [];
  let qrConfirmed = false;
  const fixture = createServer({ key: await readFile(key), cert: await readFile(cert) }, async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString('utf8');
    const body = raw ? JSON.parse(raw) : undefined;
    requests.push({ method: req.method, path: req.url, authorization: req.headers.authorization, body });
    let data = null;
    if (req.url.endsWith('/link') && req.method === 'POST') {
      data = {
        token, book_id: 999, book_title: '测试账本',
        start_date: trip.days[0].date, end_date: trip.days.at(-1).date,
      };
    }
    if (req.url.endsWith('/sync')) data = { created: 2, updated: 1, unchanged: 0, stale: 1 };
    if (req.url.endsWith('/qr/start')) {
      qrConfirmed = false;
      data = {
        code: qrCode, poll_token: pollToken,
        expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
      };
    }
    if (req.url.endsWith('/qr/status')) data = qrConfirmed
      ? {
          status: 'linked',
          link: {
            token: qrBearer, book_id: 888, book_title: '扫码账本',
            start_date: trip.days[0].date, end_date: trip.days.at(-1).date,
          },
        }
      : { status: 'pending', link: null };
    if (req.url.endsWith('/qr/cancel')) data = { cancelled: !qrConfirmed };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ code: 0, message: 'success', data }));
  });
  await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve));

  const socket = new PGLiteSocketServer({ db, host: '127.0.0.1', port: 0, maxConnections: 20 });
  await socket.start();
  const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', '5189'], {
    env: {
      ...process.env, NODE_ENV: 'production', APP_ORIGIN: origin, BETTER_AUTH_URL: origin,
      DATABASE_URL_POOLED: `postgresql://postgres@${socket.getServerConn()}/postgres?sslmode=disable`,
      BETTER_AUTH_SECRET: crypto.randomUUID(), APP_ACCESS_CODE: crypto.randomUUID(),
      GITHUB_CLIENT_ID: '', GOOGLE_CLIENT_ID: '',
      USEFUL_TRAVELOGUE_API_URL: `https://127.0.0.1:${fixture.address().port}/api/v1`,
      NODE_EXTRA_CA_CERTS: cert,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  try {
    let ready = false;
    for await (const chunk of child.stdout.iterator({ destroyOnReturn: false })) {
      if (chunk.toString().includes('Ready')) {
        ready = true;
        break;
      }
    }
    assert.equal(ready, true);
    const browser = await chromium.launch(process.env.CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.CHROMIUM_EXECUTABLE, args: ['--no-sandbox'] }
      : { channel: 'chrome' });
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 844 } });
      await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === '/api/city-cover' || url.pathname.startsWith('/api/amap/')) {
          return route.fulfill({ json: { ok: true, forecastsByCity: {}, covers: {} } });
        }
        return route.continue();
      });
      const allResponseBodies = [];
      page.on('response', async res => {
        if (res.request().method() === 'POST' && res.url().startsWith(origin)) {
          try { allResponseBodies.push(await res.text()); } catch {}
        }
      });
      const button = name => page.getByRole('button', { name, exact: true }).first();
      await page.goto(origin + '/login');
      await page.locator('input[autocomplete~=username]').fill('tester');
      await page.locator('input[autocomplete=current-password]').fill(password);
      await button('登录').click();
      await page.waitForURL(origin + '/');
      await page.goto(origin + '/trip/integration-fixture/costs');
      await button('好用旅记').click();
      await button('生成关联二维码').waitFor();
      assert.equal(requests.length, 0, 'QR should not start just by opening the modal');
      await button('改用一次性授权码').click();
      await page.getByLabel('一次性授权码', { exact: true }).fill(code);
      await button('关联账本').click();
      await page.getByText('已关联：测试账本').waitFor();
      await button('同步行程').click();
      await button('确认同步').click();
      await page.getByText(/同步完成：新增 2 项，更新 1 项，未变 0 项/).waitFor();
      await page.getByText(/另有 1 项已不在当前 TripMap 日程中/).waitFor();
      await button('关闭').click();
      await page.setViewportSize({ width: 390, height: 844 });
      await button('好用旅记').click();
      await page.getByText('已关联：测试账本').waitFor();
      await button('撤销关联').click();
      const confirmation = page.getByRole('alertdialog');
      await confirmation.getByRole('button', { name: '撤销关联', exact: true }).click();
      await page.getByText('关联已撤销，已同步日程仍保留在好用旅记。').waitFor();
      assert.equal(requests.length, 3);
      assert.deepEqual(requests[0].body, {
        code, trip_id: trip.id, trip_name: trip.name,
        start_date: trip.days[0].date, end_date: trip.days.at(-1).date,
      });
      assert.equal(requests[1].authorization, 'Bearer ' + token);
      assert.equal(requests[1].body.trip_id, trip.id);
      assert.ok(requests[1].body.stops.length > 0);
      assert.equal(requests[2].authorization, 'Bearer ' + token);
      assert.equal(requests[2].method, 'DELETE');
      assert.equal(await prisma.usefulTravelogueLink.count(), 0);
      await button('生成关联二维码').click();
      const qr = page.getByRole('img', { name: '好用旅记扫码关联二维码' });
      await qr.waitFor();
      const qrStart = requests.find(r => r.path.endsWith('/qr/start'));
      assert.deepEqual(qrStart.body, {
        trip_id: trip.id, trip_name: trip.name,
        start_date: trip.days[0].date, end_date: trip.days.at(-1).date,
      });
      // Closing only stops the browser timer; it neither cancels the grant nor
      // loses the server-side pending credential.
      await button('关闭').click();
      await page.waitForTimeout(3500);
      const countWhileClosed = requests.length;
      await page.waitForTimeout(3500);
      assert.equal(requests.length, countWhileClosed, 'poll timer stopped when modal closed');
      assert.equal(await prisma.usefulTraveloguePendingQr.count(), 1);
      assert.equal(requests.some(r => r.path.endsWith('/qr/cancel')), false);
      qrConfirmed = true;
      await button('好用旅记').click();
      await page.getByText('已关联：扫码账本').waitFor({ timeout: 15000 });
      const qrPolls = requests.filter(r => r.path.endsWith('/qr/status'));
      assert.ok(qrPolls.length > 0);
      assert.ok(qrPolls.every(r => r.body.poll_token === pollToken && r.authorization === undefined));
      assert.equal(await prisma.usefulTraveloguePendingQr.count(), 0);
      const persisted = await prisma.usefulTravelogueLink.findUnique({ where: { tripId: trip.id } });
      assert.equal(persisted.token, qrBearer);
      assert.ok(allResponseBodies.every(body =>
        !body.includes(token) && !body.includes(qrBearer) && !body.includes(pollToken)),
      'poll and link credentials must remain server-side');
      await button('撤销关联').click();
      await confirmation.getByRole('button', { name: '撤销关联', exact: true }).click();
      await page.getByText('关联已撤销，已同步日程仍保留在好用旅记。').waitFor();
      await button('生成关联二维码').click();
      await qr.waitFor();
      await button('取消扫码关联').click();
      await page.getByText('扫码关联已取消。').waitFor();
      assert.equal(await prisma.usefulTraveloguePendingQr.count(), 0);
      assert.equal(await prisma.usefulTravelogueLink.count(), 0);
    } finally {
      await browser.close();
    }
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
      await once(child, 'exit');
    }
    await socket.stop();
    fixture.closeAllConnections();
    await new Promise(resolve => fixture.close(resolve));
    await rm(certDir, { recursive: true, force: true });
  }
});
