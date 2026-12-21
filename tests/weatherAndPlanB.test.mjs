import assert from 'node:assert/strict';
import { ServerResponse } from 'node:http';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';
import { planOneDay } from '../src/services/llmService.ts';
import { DEFAULT_PLAN_PREFS } from '../src/types/trip.ts';
import { planningDay, protectedStopIds, reorderRemaining } from '../src/utils/planning.ts';
import { mergeSharedFields, TripSync } from '../src/utils/tripSync.ts';
import { fake, resetFake } from './helpers/fakeServer.mjs';

registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.includes('/server/') && specifier.startsWith('.')) {
      if (specifier === '../storage.js') {
        return { url: new URL('./helpers/fakeServer.mjs', import.meta.url).href, shortCircuit: true };
      }
      return next(specifier.replace(/\.js$/, '.ts'), context);
    }
    return next(specifier, context);
  },
});
const { amapRoutes } = await import('../server/routes/amap.ts');
const route = amapRoutes.find(r => r.method === 'GET' && r.path === '/api/amap/weather');
beforeEach(resetFake);

async function weatherRequest(cities, status = 200) {
  const parsedUrl = new URL('http://localhost/api/amap/weather');
  parsedUrl.searchParams.set('cities', cities);
  const res = new ServerResponse({ method: 'GET' });
  let response;
  res.end = body => { response = JSON.parse(body); };
  await route.handle({ parsedUrl, res, isAdmin: false });
  assert.equal(res.statusCode, status);
  return response;
}

const weather = { date: '2027-01-01', dayWeather: '阵雨', nightWeather: '阴', dayTemp: '25', nightTemp: '19' };

test('weather without a key is silent and oversized queries are rejected', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  assert.deepEqual(await weatherRequest('泉州'), { ok: true, weatherByDate: {}, forecastsByCity: {} });
  await weatherRequest('城'.repeat(301), 400);
  assert.equal(fetch.mock.callCount(), 0);
});

test('weather resolves each city once, maps casts and expires at 30 minutes', async t => {
  fake.config.amapWebServiceKey = 'test';
  const calls = [];
  let now = Date.parse('2027-01-01T00:00:00Z');
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input);
    calls.push([url.pathname, Object.fromEntries(url.searchParams)]);
    if (url.pathname.endsWith('/district')) {
      return Response.json({ status: '1', districts: [{ adcode: '350500' }] });
    }
    const casts = [{ date: weather.date, dayweather: '阵雨', nightweather: '阴', daytemp: '25', nighttemp: '19' }];
    return Response.json({ status: '1', forecasts: [{ casts }] });
  });
  const expected = { ok: true, forecastsByCity: { 泉州: [weather] } };
  assert.deepEqual(await weatherRequest(' 泉州 ,泉州,,'), expected);
  assert.deepEqual(calls, [
    ['/v3/config/district', { keywords: '泉州', subdistrict: '0', key: 'test' }],
    ['/v3/weather/weatherInfo', { city: '350500', extensions: 'all', key: 'test' }],
  ]);
  now += 30 * 60_000 - 1;
  assert.deepEqual(await weatherRequest('泉州'), expected);
  assert.equal(calls.length, 2);
  now++;
  assert.deepEqual(await weatherRequest('泉州'), expected);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[2], calls[1]);
});

test('weather limits requests to five distinct cities and isolates failures', async t => {
  fake.config.amapWebServiceKey = 'test';
  const cities = [];
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input);
    const city = url.searchParams.get('keywords');
    if (!city) {
      const casts = [{ date: weather.date, dayweather: '阵雨', nightweather: '阴', daytemp: '25', nighttemp: '19' }];
      return Response.json({ status: '1', forecasts: [{ casts }] });
    }
    cities.push(city);
    if (city === '福州') return Response.json({ status: '1', districts: [{ adcode: '350100' }] });
    if (city === '厦门') throw new Error('offline');
    return Response.json({ status: '0' });
  });
  const data = await weatherRequest('龙岩,厦门,厦门,福州,宁德,漳州,南平');
  assert.deepEqual(cities, ['龙岩', '厦门', '福州', '宁德', '漳州']);
  assert.deepEqual(data.forecastsByCity, { 福州: [weather] });
});

test('Plan B pins shared arrivals and locks, reorders pending stops and offers today’s backup', async t => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  const day = {
    id: 'day', date: weather.date, segments: {}, alternativeIds: ['museum'],
    stops: ids.map(id => ({ id, placeId: id, locked: id === 'e' })),
  };
  const trip = {
    days: [day], stopArrivals: { a: 1, b: 2, other: 3 },
    places: [...ids, 'cafe', 'museum'].map(id => ({ id, name: id, category: 'spot', lng: 118, lat: 24 })),
  };
  const projected = planningDay(day, trip.stopArrivals);
  assert.deepEqual(protectedStopIds(projected), new Set(['a', 'b', 'e']));
  let request;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    request = JSON.parse(init.body);
    const existing = ref => ({ kind: 'existing', ref, memo: 'change', startTime: '15:00', stayMinutes: 30 });
    const timeline = [
      existing('b'), existing('a'), existing('d'), { kind: 'pool', placeId: 'museum' }, existing('e'), existing('c'),
    ];
    const removed = [{ ref: 'a' }, { ref: 'e' }];
    return Response.json({ ok: true, text: JSON.stringify({ timeline, removed }) });
  });
  const replanNote = '下雨换室内';
  const result = await planOneDay({
    trip, day: projected, prefs: { ...DEFAULT_PLAN_PREFS, dayStart: '14:30' }, answers: [], weather, replanNote,
  });
  const input = JSON.parse(request.input);
  assert.deepEqual(input.当日天气, weather);
  assert.equal(input.用户偏好.每天开始时间, '14:30');
  assert.equal(input.这一天.replanNote, replanNote);
  assert.deepEqual(input.这一天.stops.filter(s => s.arrived && s.protectedStop).map(s => s.stopId), ['a', 'b']);
  assert.deepEqual(input.这一天.alternativeIds, ['museum']);
  assert.equal(input.这一天.candidatePool[0].placeId, 'museum');
  assert.deepEqual(result.removed, []);
  assert.deepEqual(result.items.map(i => i.stopId ?? i.placeId), ['a', 'b', 'd', 'museum', 'c', 'e']);
  for (const item of result.items.filter(i => projected.arrivedStopIds.has(i.stopId))) {
    assert.deepEqual([item.startTime, item.memo, item.stayMinutes], [null, '', null]);
  }
  const applied = reorderRemaining(projected, result.items.filter(i => i.stopId).map(i => i.stopId));
  assert.deepEqual(applied.map(s => s.id), ['a', 'b', 'd', 'c', 'e']);
  assert.deepEqual(day.stops.map(s => s.id), ids);
});

test('atomic check marks do not trigger full saves or overwrite a local text edit', () => {
  const trip = (text, done) => ({ id: 't', checklists: [{ id: 'g', items: [{ id: 'i', text, done }] }] });
  const original = trip('车票', false);
  const checked = trip('车票', true);
  const draft = trip('返程车票', false);
  const sync = new TripSync([original], { t: 1 });
  assert.ok(sync.acceptMicroChange(checked, 2, 3));
  assert.equal(sync.changes([checked]), null);
  assert.deepEqual(mergeSharedFields(draft, checked).checklists, trip('返程车票', true).checklists);
  const [change] = sync.changes([draft]).changes;
  assert.equal(change.version, 3);
  assert.deepEqual(change.trip.checklists, trip('返程车票', true).checklists);
});
