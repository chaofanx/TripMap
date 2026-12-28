import assert from 'node:assert/strict';
import { test } from 'node:test';
import { llmRespondSchema } from '../server/schemas.ts';
import { cleanSmartImport, parseExpenseReceipt } from '../src/services/llmService.ts';
import * as mapService from '../src/services/mapService.ts';

const images = ['png', 'jpeg', 'webp'].map(ext => `data:image/${ext};base64,AA==`);

test('LLM accepts at most three bounded image DataURLs', () => {
  assert.ok(llmRespondSchema.safeParse({ images }).success);
  assert.ok(llmRespondSchema.safeParse({ images: ['data:image/jpg;base64,AA=='] }).success);
  for (const invalid of [
    [...images, images[0]], ['data:text/plain;base64,AA=='], ['https://example.org/a.png'],
    ['data:image/gif;base64,AA=='], [images[0] + 'A'.repeat(1_500_000)],
  ]) assert.equal(llmRespondSchema.safeParse({ images: invalid }).success, false);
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
