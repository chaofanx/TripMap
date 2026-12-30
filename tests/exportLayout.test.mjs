import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildA4PrintablePages, routeNote } from '../src/utils/exportLayout.ts';

const options = {
  layout: 'duplex', detailMode: 'full', showCutLines: true, showMemoBox: false, showCost: false, sizeOverrides: {},
};
const empty = { stops: [], segments: {} };

function booklet(count, layout) {
  const days = Array.from({ length: count - 1 }, (_, i) => ({ ...empty, id: String(i + 1), dayNumber: i + 1 }));
  return buildA4PrintablePages({ days, places: [] }, {}, [], { ...options, layout });
}

test('long-edge duplex keeps each layer on the same half of the reverse and pads to four', () => {
  const { pages, cards } = booklet(9, 'duplex');
  assert.equal(cards.length, 9);
  assert.deepEqual(pages.map(p => p.rows.map(row => row && [row.left, row.right])), [
    [[12, 1], [10, 3]],
    [[2, 11], [4, 9]],
    [[8, 5], null],
    [[6, 7], null],
  ]);
  assert.deepEqual(pages.map(p => [p.pageNumber, p.totalPages]), [[1, 4], [2, 4], [3, 4], [4, 4]]);
});

test('simplex puts both faces of the same layer on one sheet', () => {
  for (const count of [2, 4, 5, 8, 11, 12]) {
    const { pages } = booklet(count, 'single');
    const duplex = booklet(count, 'duplex');
    assert.equal(pages.length, Math.ceil(count / 4));
    const firstHalf = [];
    const secondHalf = [];
    for (const [i, { rows: [front, back] }] of pages.entries()) {
      const sheet = Math.floor(i / 2) * 2;
      assert.deepEqual(front, duplex.pages[sheet].rows[i % 2]);
      assert.deepEqual(back, duplex.pages[sheet + 1].rows[i % 2]);
      firstHalf.push(front.right, back.left);
      secondHalf.unshift(back.right, front.left);
    }
    assert.deepEqual([...firstHalf, ...secondHalf], Array.from({ length: pages.length * 4 }, (_, i) => i + 1));
  }
});

const places = ['spot', 'food', 'transport_hub', 'photo', 'hotel'].map((category, i) => ({
  category, id: String(i), name: category, visitMinutes: 10, cost: 1, bookingNote: '预约', bookingRequired: true,
}));
const byId = Object.fromEntries(places.map(p => [p.id, p]));
const transit = { mode: 'transit', durationMinutes: 15, transportNote: '换乘提示', autoSummary: '2号线 → 1号线' };
const day = {
  id: 'd', dayNumber: 1, stayHotelId: '4', luggageNote: '寄存', dayNote: '行动建议', alternativeIds: ['1', '3'],
  stops: places.slice(0, 3).map(p => ({ id: p.id, placeId: p.id, timeSlot: '10:00', stopMemo: '建议' })),
  segments: { '0__1': transit, '1__2': transit, '0__2': transit },
};
function plan(changes) {
  return buildA4PrintablePages({ days: [day], places }, byId, places, { ...options, ...changes });
}

test('category filter applies to index, alerts, hotels, backups, totals and original edges only', () => {
  const { cards: [overview, card] } = plan({ categories: ['spot', 'transport_hub', 'photo'] });
  assert.equal(overview.indexDays[0].stops.length, 2);
  assert.deepEqual(overview.bookingAlerts.map(p => p.id), ['0', '2', '3']);
  assert.deepEqual(card.leftStops.map(s => [s.orderNumber, s.place.id]), [[1, '0'], [2, '2']]);
  assert.equal(card.leftStops[0].outgoingSegment, null);
  assert.equal(card.leftStops[1].incomingSegment, null);
  assert.equal(card.transitMinutes, 0);
  assert.equal(card.visitMinutes, 20);
  assert.equal(card.stayHotel, null);
  assert.equal(card.day.luggageNote, '');
  assert.equal(card.footer, '今日备忘 · 行动建议\n当天备选 · photo');
  assert.equal(day.stops.length, 3);
  assert.equal(plan({ categories: ['hotel'] }).cards[1].leftStops.length, 0);
});

test('compact itinerary omits advice and reservations, routes opt in to transfers without AI notes', () => {
  for (const detailMode of ['compact', 'routes']) {
    const { cards: [overview, card] } = plan({ detailMode });
    assert.deepEqual(overview.bookingAlerts, []);
    assert.equal(card.footer, '');
    assert.equal(card.day.luggageNote, '');
    assert.equal(card.leftStops[0].stop.timeSlot, '10:00');
    assert.equal(card.leftStops[0].outgoingSegment, detailMode === 'compact' ? null : transit);
  }
  assert.equal(routeNote(transit, 'routes'), '2号线 → 1号线');
  assert.equal(routeNote({ ...transit, autoSummary: '' }, 'routes'), '换乘提示');
  assert.equal(routeNote({ ...transit, autoSummary: '', aiPlanned: true }, 'routes'), '');
});

test('booklet paginates long day indexes and stop lists without wide cards or lost stops', () => {
  const { cards } = booklet(32, 'duplex');
  assert.equal(cards.filter(c => c.kind === 'overview').flatMap(c => c.indexDays).length, 31);
  const stops = Array.from({ length: 45 }, (_, i) => ({ id: String(i), placeId: '0' }));
  const long = buildA4PrintablePages({ places, days: [{ ...day, stops }] }, byId, [], {
    ...options, sizeOverrides: { d: 'wide', overview: 'wide' },
  });
  assert.ok(long.cards.every(c => c.span === 'quarter'));
  assert.ok(long.cards.length > 2);
  assert.deepEqual(long.cards.slice(1).flatMap(c => c.leftStops.map(s => s.stop)), stops);
});
