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

test('long-edge duplex: cut across the middle, stack top halves before bottom halves', () => {
  const { pages, cards } = booklet(9, 'duplex');
  assert.equal(cards.length, 9);
  assert.deepEqual(pages.map(p => p.rows.map(row => row && [row.left, row.right])), [
    [['back', 'front'], [7, 4]],
    [[1, 'blank'], [5, 6]],
    [[9, 2], null],
    [[3, 8], null],
  ]);
  assert.deepEqual(pages.map(p => [p.pageNumber, p.totalPages]), [[1, 4], [2, 4], [3, 4], [4, 4]]);
});

test('simplex: cut and pair the two printed halves back to back before folding', () => {
  const { pages } = booklet(6, 'single');
  assert.deepEqual(pages.map(p => p.rows.map(row => [row.left, row.right])), [
    [['back', 'front'], [1, 6]],
    [[5, 2], [3, 4]],
  ]);
});

test('folding and nesting yields covers, consecutive body pages and padding only at the end', () => {
  for (const layout of ['single', 'duplex']) {
    for (const count of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 20, 32]) {
      const { pages, cards } = booklet(count, layout);
      const strips = layout === 'single'
        ? pages.map(page => page.rows)
        : [0, 1].flatMap(half => pages.filter((_, i) => i % 2 === 0)
          .map((page, sheet) => [page.rows[half], pages[2 * sheet + 1].rows[half]])
          .filter(([front, back]) => front || back));
      assert.equal(strips[0][1].left, 1);
      assert.equal(strips[1][0].right, 2);
      const firstHalf = [];
      const secondHalf = [];
      for (const [i, [outside, inside]] of strips.entries()) {
        assert.equal(outside.layer, i + 1);
        assert.equal(inside.layer, i + 1);
        assert.equal(outside.side, '正');
        assert.equal(inside.side, '反');
        firstHalf.push(outside.right, inside.left);
        secondHalf.unshift(inside.right, outside.left);
      }
      assert.deepEqual([...firstHalf, ...secondHalf], [
        'front', ...cards.map((_, i) => i + 1),
        ...Array(strips.length * 4 - cards.length - 2).fill('blank'), 'back',
      ]);
    }
  }
});

test('loose cut cards still start at the overview without covers', () => {
  const { pages } = booklet(4, 'cards');
  assert.equal(pages[0].rows[0].left.kind, 'overview');
  assert.equal(pages[0].rows[0].right.day.dayNumber, 1);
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

test('continuous pagination shares a panel across short days in both booklets and loose cards', () => {
  const days = [1, 2, 3].map(n => ({
    ...empty, id: String(n), dayNumber: n, stops: [{ id: 'start', placeId: '0' }],
  }));
  for (const layout of ['single', 'duplex', 'cards']) {
    const build = pagination => buildA4PrintablePages({ days, places }, byId, [], {
      ...options, layout, pagination, showMemoBox: true,
    });
    assert.deepEqual(build('daily').cards.map(c => c.kind), ['overview', 'day', 'day', 'day']);
    const { cards } = build('continuous');
    assert.equal(cards.length, 2);
    assert.equal(cards[1].kind, 'continuous');
    assert.deepEqual(cards[1].sections.map(s => s.day.dayNumber), [1, 2, 3]);
    assert.ok(cards[1].sections.every(s => s.leftStops[0].orderNumber === 1));
  }
});

test('continuous pagination carries routes over page breaks and keeps each footer with its last stop', () => {
  const stops = Array.from({ length: 30 }, (_, i) => ({ id: String(i), placeId: '0' }));
  const segments = Object.fromEntries(stops.slice(1).map((stop, i) => [`${i}__${stop.id}`, transit]));
  const days = [
    { ...empty, id: 'a', dayNumber: 1, stops: stops.slice(0, 1) },
    { ...day, id: 'b', dayNumber: 2, stops, segments },
    { ...empty, id: 'c', dayNumber: 3, dayNote: '休息' },
  ];
  const { cards } = buildA4PrintablePages({ places, days }, byId, [], {
    ...options, pagination: 'continuous', showMemoBox: true,
  });
  assert.deepEqual(cards[1].sections.map(s => s.cardKey), ['a', 'b']);
  const sections = cards.slice(1).flatMap(c => c.sections);
  const parts = sections.filter(s => s.cardKey === 'b');
  assert.ok(parts.length > 1);
  assert.deepEqual(parts.flatMap(p => p.leftStops.map(s => s.stop)), stops);
  parts.forEach((p, index) => {
    assert.equal(p.partIndex, index);
    assert.equal(p.totalParts, parts.length);
    assert.equal(p.showDayNote, index === parts.length - 1);
    assert.equal(p.leftStops[0].incomingSegment, index === 0 ? null : transit);
  });
  assert.equal(sections.at(-1).footer, '今日备忘 · 休息');
  assert.equal(sections.at(-1).leftStops.length, 0);
});
