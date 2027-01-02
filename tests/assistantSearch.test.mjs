import assert from 'node:assert/strict';
import test from 'node:test';
import { checkEvent, discoverEvents, inspectDay } from '../src/services/assistantSearch.ts';

const date = '2027-01-04';
const day = {
  dayNumber: 2, date, stops: [
    { id: 'a', placeId: '1', timeSlot: '09:00-11:00' },
    { id: 'b', placeId: '2', timeSlot: '14:00' },
  ],
};
const trip = {
  city: '上海', cities: ['上海', '杭州'], days: [day],
  places: [
    { id: '1', name: '西湖', district: '杭州市西湖区', category: 'spot', lat: 30, lng: 120,
      openingHours: '周一闭馆', visitMinutes: 30, bookingRequired: true, notes: 'PRIVATE' },
    { id: '2', name: '私人酒店', category: 'hotel', lat: 30.01, lng: 120 },
  ],
  bookings: [{ placeId: '1', date, status: 'booked', confirmationNo: 'PRIVATE' }],
};
const source = {
  title: '新年展', snippet: '湖畔美术馆 2027年1月1日到5日', publishedAt: '2026-12-21', url: 'https://city.example/event',
};
const event = {
  dayNumber: 2, afterStopId: 'a', title: '新年展', venue: '湖畔美术馆', city: '杭州', sourceId: 1,
  dateEvidence: '2027年1月1日到5日', startDate: '2027-01-01', endDate: '2027-01-05',
  visitStart: '11:30', visitEnd: '13:30',
};

test('daily event discovery uses the target day and public stops only', async t => {
  const signal = new AbortController().signal;
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ sources: [source] }));
  assert.match((await discoverEvents(trip, { ...day, date: '' }, '杭州', signal)).warning, /日期/);
  assert.match((await discoverEvents(trip, day, '南京', signal)).warning, /城市/);
  assert.equal(fetch.mock.callCount(), 0);
  const result = await discoverEvents(trip, day, '杭州', signal);
  assert.deepEqual(result.sources, [source]);
  const [url, request] = fetch.mock.calls[0].arguments;
  assert.equal(url, '/api/assistant/search');
  assert.match(request.body, /杭州 2027年01月04日 西湖/);
  assert.doesNotMatch(request.body, /PRIVATE|私人酒店|上海|lng|lat/);
});

test('inspection checks each venue once, keeps local conflicts and reports unverified stops', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ message: '额度不足' }, { status: 429 }));
  const result = await inspectDay(trip, { ...day, stops: [...day.stops, day.stops[0]] }, new AbortController().signal);
  assert.equal(fetch.mock.callCount(), 1);
  assert.match(fetch.mock.calls[0].arguments[1].body, /杭州 西湖 2027-01-04/);
  assert.doesNotMatch(fetch.mock.calls[0].arguments[1].body, /PRIVATE|私人酒店/);
  assert.equal(result.checks[0].booked, true);
  assert.match(result.checks[0].localRisks[0], /周一闭馆/);
  assert.deepEqual(result.unchecked, ['西湖']);
  assert.equal(result.warning, '额度不足');
});

test('event checks reject unknown sources, ungrounded dates, out-of-range events and stale stops before routing', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('no request expected'));
  for (const [patch, reason] of [
    [{ sourceId: 2 }, /来源/], [{ venue: '其他地点' }, /场馆/],
    [{ dateEvidence: source.publishedAt }, /依据/], [{ endDate: '2027-01-03' }, /日期/],
    [{ afterStopId: 'removed' }, /站点/],
  ]) assert.match((await checkEvent(trip, {}, { ...event, ...patch }, [source])).warning, reason);
  const old = { ...source, snippet: source.snippet.replace('2027', '2026') };
  assert.match((await checkEvent(trip, {}, { ...event, dateEvidence: '2026年1月1日到5日' }, [old])).warning, /年份/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('event matching accounts for both routes, explicit end time, missing slots and estimated travel', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async url => {
    if (url.startsWith('/api/amap/search')) {
      return Response.json({ source: 'amap', items: [{ name: event.venue, source: 'amap', lng: 120, lat: 30.005 }] });
    }
    return Response.json({ ok: true, durationMinutes: 12, distanceMeters: 700 });
  });
  const check = (patch = {}, config = { amapWebServiceConfigured: true }) =>
    checkEvent(trip, config, { ...event, ...patch }, [source]);
  const result = await check();
  assert.equal(fetch.mock.callCount(), 3);
  assert.equal(result.warning, undefined);
  assert.equal(result.source, source.url);
  assert.equal(result.toEvent.estimated, false);
  assert.equal(result.fromEvent.minutes, 12);
  assert.match((await check({ visitStart: '11:05' })).warning, /冲突/);
  assert.match((await check({ visitEnd: '13:59' })).warning, /冲突/);
  assert.match((await check({ visitStart: null })).warning, /不完整/);
  assert.equal((await check({}, {})).toEvent.estimated, true);
  fetch.mock.mockImplementation(async () => Response.json({ items: [
    { name: event.venue, source: 'amap', lng: 110, lat: 30 },
  ] }));
  assert.match((await check()).warning, /30 公里/);
  fetch.mock.mockImplementation(async () => Response.json({ items: [] }));
  assert.match((await check()).warning, /未匹配/);
});
