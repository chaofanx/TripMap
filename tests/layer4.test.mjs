import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { llmRespondSchema } from '../server/schemas.ts';
import { cleanSmartImport, parseExpenseReceipt } from '../src/services/llmService.ts';
import * as mapService from '../src/services/mapService.ts';
import {
  applyOfflineOp, collectTripVoucherUrls, createOfflineVault, prewarmTripVouchers,
} from '../src/utils/offlineVault.ts';
import { fake } from './helpers/fakeServer.mjs';

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.includes('/server/')) {
      if (specifier === '../storage.js' || specifier === './prismaClient.js') {
        return { url: new URL('./helpers/fakeServer.mjs', import.meta.url).href, shortCircuit: true };
      }
      if (specifier.endsWith('.js')) return nextResolve(specifier.replace(/\.js$/, '.ts'), context);
    }
    return nextResolve(specifier, context);
  },
});
const { llmRoutes } = await import('../server/routes/llm.ts');
hooks.deregister();

const images = ['png', 'jpeg', 'webp'].map(ext => `data:image/${ext};base64,AA==`);

test('LLM accepts at most three bounded image DataURLs', () => {
  assert.ok(llmRespondSchema.safeParse({ images }).success);
  assert.ok(llmRespondSchema.safeParse({ images: ['data:image/jpg;base64,AA=='] }).success);
  for (const invalid of [
    [...images, images[0]], ['data:text/plain;base64,AA=='], ['https://example.org/a.png'],
    ['data:image/gif;base64,AA=='], [images[0] + 'A'.repeat(1_500_000)],
  ]) assert.equal(llmRespondSchema.safeParse({ images: invalid }).success, false);
});

test('POST /api/llm/respond sends ordered multimodal content through the Responses SDK', async t => {
  Object.assign(fake.config, { llmBaseUrl: 'https://models.example/v1', llmModel: 'test', llmApiKey: 'test' });
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const request = new Request(url, init);
    assert.equal(request.url, 'https://models.example/v1/responses');
    requests.push(await request.json());
    return Response.json({
      object: 'response', status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text: '{}' }] }],
    });
  });
  const route = llmRoutes.find(r => r.method === 'POST' && r.path === '/api/llm/respond');
  for (const body of [{ input: '行程', images }, { input: '  ', images }, { input: '纯文本', images: [] }]) {
    const req = { body, headers: {}, socket: { remoteAddress: '127.0.0.1' } };
    const res = { setHeader() {}, end(chunk) { this.json = JSON.parse(chunk); } };
    await route.handle({ req, res, isAdmin: false });
    assert.equal(res.json.ok, true);
  }
  const parts = images.map(image_url => ({ type: 'input_image', image_url, detail: 'auto' }));
  assert.deepEqual(requests[0].input, [{ role: 'user', content: [{ type: 'input_text', text: '行程' }, ...parts] }]);
  assert.equal(requests[0].store, false);
  assert.deepEqual(requests[1].input, [{ role: 'user', content: parts }]);
  assert.equal(requests[2].input, '纯文本');
});

test('smart import cleans untrusted rows without accepting model attachments', () => {
  const output = {
    places: [null, { name: ' ' }, { name: ' 公园 ', category: 'bad', cost: -1, visitMinutes: 99999, bookingRequired: 'false' },
      { name: '餐厅', category: 'food', visitMinutes: 45, cost: '42.30', bookingRequired: true, notes: ' 靠窗 ' }],
    transports: [{}, { kind: 'train', code: ' G10 ', date: '2026-02-30', depTime: '8:03', arrTime: '26:23' }],
    bookings: [{ title: '民宿', category: 'bad', status: 'unknown', images, confirmationNo: ' 003 ', cost: 1e10,
      date: '2026-03-01', endDate: '2026-02-01' }, {}],
  };
  assert.deepEqual(JSON.parse(JSON.stringify(cleanSmartImport(output))), {
    places: [
      { name: '公园', category: 'spot', bookingRequired: false },
      { name: '餐厅', category: 'food', visitMinutes: 45, cost: 42.3, bookingRequired: true, notes: '靠窗' },
    ],
    transports: [{ title: 'G10', kind: 'train', code: 'G10', depLocation: '', arrLocation: '', depTime: '08:03' }],
    bookings: [{ title: '民宿', category: 'other', status: 'pending', confirmationNo: '003', date: '2026-03-01' }],
  });
});

test('receipt preserves valid fields and drops invalid amounts, times and categories', async t => {
  const input = { imageDataUrl: images[0] };
  let data = { amount: '38.126', currency: 'USD', category: 'ticket', date: '2026-05-01', time: '9:07', note: ' 景点 ', images };
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    assert.deepEqual(JSON.parse(init.body).images, [images[0]]);
    return Response.json({ ok: true, text: JSON.stringify(data) });
  });
  assert.deepEqual(await parseExpenseReceipt(input), {
    amount: 38.13, currency: 'USD', category: 'ticket', date: '2026-05-01', time: '09:07', note: '景点',
  });
  data = { amount: -100, currency: 'unknown', category: 'cash', date: 'yesterday', time: '25:00', note: false };
  assert.equal(JSON.stringify(await parseExpenseReceipt(input)), '{}');
});

function memoryVault() {
  const store = new Map();
  return createOfflineVault(async (key, update) => {
    if (update) store.set(key, structuredClone(update(store.get(key))));
    return structuredClone(store.get(key));
  });
}

const vote = { id: 'a', createdAt: 2, kind: 'micro', change: { tripId: 't', kind: 'place_vote', placeId: 'p', wanted: true } };
const bill = { id: 'b', createdAt: 1, kind: 'expense', tripId: 't', previous: null, expense: { id: 'e', amount: 25 } };

test('workspace snapshots are isolated and pending projections are idempotent', async () => {
  const vault = memoryVault();
  const snapshot = {
    trips: [{ id: 't' }], versions: { t: 1 }, roles: { t: 'owner' }, sharedTripIds: ['t'],
    activeTripId: 't', config: {}, savedAt: 100,
  };
  await vault.saveWorkspaceSnapshot('u', snapshot);
  assert.deepEqual(await vault.loadWorkspaceSnapshot('u'), snapshot);
  assert.equal(await vault.loadWorkspaceSnapshot('other'), undefined);
  const trip = [vote, bill, vote, bill].reduce((plan, op) => applyOfflineOp(plan, op, 'u'), snapshot.trips[0]);
  assert.deepEqual(trip.placeVotes.p, ['u']);
  assert.deepEqual(trip.expenses, [bill.expense]);
  assert.deepEqual(applyOfflineOp(trip, { ...bill, previous: bill.expense, expense: null }, 'u').expenses, []);
});

test('FIFO replay stops on offline, preserves new appends and retries only outstanding items', async () => {
  const vault = memoryVault();
  const next = { ...vote, id: 'c' };
  for (const op of [vote, bill, next]) await vault.enqueueOfflineOp('u', op);
  assert.deepEqual(await vault.listOfflineOps('other'), []);
  const visited = [];
  const later = { ...vote, id: 'd' };
  const outcome = await vault.replayOfflineQueue('u', async op => {
    visited.push(op.id);
    if (op.id === 'b') return 'offline';
    await vault.enqueueOfflineOp('u', later);
    return 'ok';
  });
  assert.equal(outcome, 'offline');
  assert.deepEqual(visited, ['a', 'b']);
  await assert.rejects(vault.replayOfflineQueue('u', async () => { throw new Error('conflict'); }));
  assert.deepEqual(await vault.listOfflineOps('u'), [bill, next, later]);
  await vault.replayOfflineQueue('u', async op => {
    visited.push(op.id);
    return 'ok';
  });
  assert.deepEqual(visited, ['a', 'b', 'b', 'c', 'd']);
  assert.deepEqual(await vault.listOfflineOps('u'), []);
});

test('only local, distinct voucher assets warm during a trip or in the seven preceding days', async t => {
  const trip = {
    bookings: [{ images: ['/uploads/a.jpg', '/uploads/../api/state', images[0]] }],
    places: [{ images: ['/uploads/a.jpg', '/uploads/b.png', 'https://other/uploads/x'] }, {}],
    days: [{ date: '2026-05-10' }, { date: '2026-05-14' }],
  };
  const expected = ['/uploads/a.jpg', '/uploads/b.png'];
  assert.deepEqual(collectTripVoucherUrls(trip), expected);
  const fetched = [];
  t.mock.method(globalThis, 'fetch', async url => fetched.push(url));
  await prewarmTripVouchers(trip, '2026-05-02');
  await prewarmTripVouchers(trip, '2026-05-15');
  assert.deepEqual(fetched, []);
  await prewarmTripVouchers(trip, '2026-05-03');
  await prewarmTripVouchers(trip, '2026-05-14');
  assert.deepEqual(fetched, [...expected, ...expected]);
});

test('map service has no legacy guide parser', () => {
  assert.equal('extractPlaceNamesFromGuideText' in mapService, false);
});

test('guide uploads send a 4 MiB file as bytes and convert inline booking images', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    calls.push({ path, ...init });
    return Response.json({ ok: true, url: '/uploads/a.png' });
  });
  const bytes = new Uint8Array(4 * 1024 * 1024);
  const file = new File([bytes], 'a.png', { type: 'image/png' });
  assert.equal(await mapService.uploadGuideImage(file), '/uploads/a.png');
  assert.equal(calls[0].body, file);
  assert.equal(calls[0].headers['Content-Type'], 'application/octet-stream');
  assert.equal(calls[0].headers['X-TripMap-Content-Type'], 'image/png');
  assert.equal(calls[0].path, '/api/upload');
  await mapService.uploadImageDataUrl('data:image/png;base64,AAEC');
  assert.equal(calls[1].body.size, 3);
  assert.equal(calls[1].body.type, 'image/png');
  await assert.rejects(mapService.uploadGuideImage(new File([bytes, 'x'], 'a.png', { type: 'image/png' })));
  assert.equal(calls.length, 2);
});
