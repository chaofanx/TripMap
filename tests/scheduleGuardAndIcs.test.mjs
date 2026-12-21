import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDayContext } from '../src/services/llmService.ts';
import { assessStopScheduleRisks } from '../src/utils/scheduleGuard.ts';
import { buildBookingIcs, formatRemindCountdown, inferBookingRemindAt } from '../src/utils/ics.ts';

function risks(openingHours, timeSlot, date = '2026-12-21', bookingNote = '') {
  return assessStopScheduleRisks({
    day: { date }, stop: { timeSlot }, place: { openingHours, bookingNote, category: 'spot' },
  }).map(r => r.kind);
}

test('closed days include weekday lists and ranges in hours and booking notes', () => {
  for (const rule of ['周一闭馆', '每周一休息', '周一、二闭馆', '逢周一闭馆', '星期六至星期一店休']) {
    assert.deepEqual(risks(rule), ['closed_day'], rule);
  }
  assert.deepEqual(risks('', '', '2026-12-22', '提前预约，周一、二闭馆'), ['closed_day']);
  assert.deepEqual(risks('周二至周三店休', '', '2026-12-23'), ['closed_day']);
  assert.deepEqual(risks('周二至周三店休'), []);
  assert.deepEqual(risks('周一不闭馆'), []);
  assert.deepEqual(risks('周一闭馆', '', ''), []);
});

test('opening hours compare the start against all windows, including overnight service', () => {
  assert.deepEqual(risks('09:00-17:00', '08:59-09:30'), ['opening_hours']);
  assert.deepEqual(risks('09:00-17:00', '09:00'), []);
  assert.deepEqual(risks('08:30–18:30', '18:30'), ['opening_hours']);
  assert.deepEqual(risks('08：30～11：30，13:00-18:00', '13：10～14：00'), []);
  assert.deepEqual(risks('08：30～11：30，13:00-18:00', '12:00'), ['opening_hours']);
  assert.deepEqual(risks('17:30-02:00', '00:15'), []);
  assert.deepEqual(risks('18:00-次日01:00', '23:50'), []);
  assert.deepEqual(risks('18:00-次日01:00', '11:00'), ['opening_hours']);
  assert.deepEqual(risks('17:30-02:00', '晚上'), []);
  assert.deepEqual(risks('以现场为准', '10:00'), []);
});

test('only outdoor photo stops with adverse weather on the visit date receive weather alerts', () => {
  const date = '2026-12-21';
  const weather = { date, dayWeather: '晴', nightWeather: '雷阵雨' };
  const input = { day: { date }, stop: {}, place: { category: 'photo', openingHours: '' }, weather };
  assert.equal(assessStopScheduleRisks(input)[0].kind, 'weather');
  assert.deepEqual(assessStopScheduleRisks({ ...input, place: { category: 'food' } }), []);
  assert.deepEqual(assessStopScheduleRisks({ ...input, weather: { ...weather, nightWeather: '晴' } }), []);
  assert.deepEqual(assessStopScheduleRisks({ ...input, day: { date: '2026-12-22' } }), []);
});

test('booking release inference handles Chinese times, leap days and year boundaries', () => {
  assert.equal(inferBookingRemindAt('2027-01-02', '提前 3 天预约'), '2026-12-30T20:00');
  for (const [time, expected] of [['晚8点', '20:00'], ['早9点', '09:00'], ['10点', '10:00'],
    ['8:00', '08:00'], ['20:00', '20:00'], ['晚上7：30', '19:30']]) {
    assert.equal(inferBookingRemindAt('2028-03-01', `提前1天${time}放票`), `2028-02-29T${expected}`);
  }
  assert.equal(inferBookingRemindAt(undefined, '提前3天'), '');
  assert.equal(inferBookingRemindAt('2026-02-30', '提前3天'), '');
  assert.equal(inferBookingRemindAt('2026-12-21', '需预约'), '');
});

test('countdowns change at midnight in Beijing', () => {
  const now = Date.parse('2026-12-20T16:01Z');
  assert.equal(formatRemindCountdown('2026-12-21T20:00', now), '今天 20:00 抢票');
  assert.equal(formatRemindCountdown('2026-12-22T20:00', now), '明天 20:00 抢票');
  assert.equal(formatRemindCountdown('2026-12-24T20:00', now), '3天后 20:00 抢票');
  assert.equal(formatRemindCountdown('2026-12-21T00:00', now), '已过抢票时间');
  assert.equal(formatRemindCountdown('2026-02-30T00:00', now), null);
  assert.equal(formatRemindCountdown(undefined, now), null);
});

test('calendar uses UTC, CRLF, escaped folded text and a ten-minute alarm', () => {
  const booking = { id: 'b', title: `门票,预约;攻略\n${'博物馆'.repeat(20)}`, remindAt: '2027-01-01T00:15' };
  const ics = buildBookingIcs(booking, '泉州');
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n'));
  assert.ok(ics.endsWith('END:VEVENT\r\nEND:VCALENDAR\r\n'));
  assert.ok(ics.includes('DTSTART:20261231T161500Z\r\n'));
  assert.ok(ics.includes('BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT10M\r\n'));
  assert.ok(ics.includes('END:VALARM\r\n'));
  assert.ok(ics.includes('门票\\,预约\\;攻略\\n'));
  assert.doesNotMatch(ics.replaceAll('\r\n', ''), /[\n\r]/);
  assert.ok(ics.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
});

test('AI context ranks voted candidates before truncation and shares counts only', () => {
  const day = { id: 'd', date: '2026-12-21', stops: [{ id: 's', placeId: 'p0' }], segments: {} };
  const places = Array.from({ length: 15 }, (_, i) => ({
    id: `p${i}`, name: `地点${i}`, lng: 100, lat: 20, category: 'spot', bookingNote: '周一闭馆',
  }));
  const placeVotes = { p0: ['alice'], p14: ['alice', 'bob'] };
  const ctx = buildDayContext({ days: [day], places, placeVotes }, day);
  assert.equal(ctx.stops[0].votesCount, 1);
  assert.equal(ctx.candidatePool[0].placeId, 'p14');
  assert.equal(ctx.candidatePool[0].votesCount, 2);
  assert.equal(ctx.candidatePool[0].bookingNote, '周一闭馆');
  assert.equal(ctx.candidatePool[1].votesCount, undefined);
  assert.doesNotMatch(JSON.stringify(ctx), /alice|bob/);
});
