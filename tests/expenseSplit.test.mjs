import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  computeSmartSplit,
  formatSettlementShareText,
  splitAmountByShares,
  splitAmountEqually,
} from '../src/utils/expenseSplit.ts';
import {
  buildExpenseFromBooking,
  calcBudgetEstimate,
  findUnrecordedBookedItems,
} from '../src/utils/expense.ts';
import { expenseChangeSchema } from '../server/schemas.ts';

const travelers = [
  { id: 'alice', name: '小明', color: '#4A6FA5' },
  { id: 'bob', name: '小红', color: '#D97757' },
  { id: 'carol', name: '小李', color: '#2F8F83' },
];

test('splitAmountEqually distributes cent remainders without losing precision', () => {
  const splits = splitAmountEqually(100, ['alice', 'bob', 'carol']);
  assert.deepEqual(splits, [
    { travelerId: 'alice', amount: 33.34 },
    { travelerId: 'bob', amount: 33.33 },
    { travelerId: 'carol', amount: 33.33 },
  ]);
  const sum = splits.reduce((acc, s) => acc + Math.round(s.amount * 100), 0);
  assert.equal(sum, 10000);
});

test('splitAmountByShares uses largest-remainder method cleanly', () => {
  const splits = splitAmountByShares(100, [
    { travelerId: 'alice', share: 2 },
    { travelerId: 'bob', share: 1 },
    { travelerId: 'carol', share: 1 },
  ]);
  assert.deepEqual(splits, [
    { travelerId: 'alice', share: 2, amount: 50 },
    { travelerId: 'bob', share: 1, amount: 25 },
    { travelerId: 'carol', share: 1, amount: 25 },
  ]);

  const odd = splitAmountByShares(10, [
    { travelerId: 'alice', share: 1 },
    { travelerId: 'bob', share: 1 },
    { travelerId: 'carol', share: 1 },
  ]);
  assert.equal(
    odd.reduce((acc, s) => acc + Math.round(s.amount * 100), 0),
    1000
  );
});

test('computeSmartSplit calculates minimal transfers and applies settlements', () => {
  const expenses = [
    {
      id: 'e1',
      category: 'hotel',
      amount: 600,
      date: '2026-10-01',
      time: '14:00',
      paidBy: 'alice',
      splitMode: 'equal',
      splits: splitAmountEqually(600, ['alice', 'bob', 'carol']),
      createdAt: 1,
    },
    {
      id: 'e2',
      category: 'food',
      amount: 150,
      date: '2026-10-01',
      time: '19:00',
      paidBy: 'bob',
      splitMode: 'equal',
      splits: splitAmountEqually(150, ['alice', 'bob', 'carol']),
      createdAt: 2,
    },
    {
      id: 'e3',
      category: 'shopping',
      amount: 80,
      date: '2026-10-01',
      time: '20:00',
      // Legacy expense without paidBy
      createdAt: 3,
    },
  ];

  const summary = computeSmartSplit(travelers, expenses, []);
  assert.equal(summary.assignedCount, 2);
  assert.equal(summary.assignedTotal, 750);
  assert.equal(summary.unassignedCount, 1);
  assert.equal(summary.unassignedTotal, 80);

  const byId = Object.fromEntries(summary.balances.map((b) => [b.traveler.id, b]));
  // Alice paid 600, consumed 250 => +350
  assert.equal(byId.alice.net, 350);
  // Bob paid 150, consumed 250 => -100
  assert.equal(byId.bob.net, -100);
  // Carol paid 0, consumed 250 => -250
  assert.equal(byId.carol.net, -250);

  assert.deepEqual(summary.transfers, [
    { fromId: 'carol', toId: 'alice', amount: 250 },
    { fromId: 'bob', toId: 'alice', amount: 100 },
  ]);

  // After Carol pays Alice 250, only Bob -> Alice 100 remains
  const settled = computeSmartSplit(travelers, expenses, [
    { id: 's1', fromId: 'carol', toId: 'alice', amount: 250, settledAt: 10 },
  ]);
  assert.equal(settled.settledTotal, 250);
  assert.deepEqual(settled.transfers, [
    { fromId: 'bob', toId: 'alice', amount: 100 },
  ]);

  const text = formatSettlementShareText({ name: '泉州三日游' }, settled);
  assert.match(text, /小红 → 小明：¥100\.00/);
});

test('expenseChangeSchema accepts per-person payer and split fields', () => {
  const payload = {
    tripId: 'trip_1',
    previous: null,
    expense: {
      id: 'exp_1',
      category: 'food',
      amount: 120,
      date: '2026-10-01',
      time: '12:30',
      createdAt: 100,
      paidBy: 'alice',
      splitMode: 'equal',
      bookingId: 'bk_1',
      splits: [
        { travelerId: 'alice', amount: 60 },
        { travelerId: 'bob', amount: 60 },
      ],
    },
  };
  const parsed = expenseChangeSchema.parse(payload);
  assert.equal(parsed.expense?.paidBy, 'alice');
  assert.equal(parsed.expense?.splitMode, 'equal');
  assert.equal(parsed.expense?.bookingId, 'bk_1');
  assert.equal(parsed.expense?.splits?.length, 2);
});

test('calcBudgetEstimate includes bookings & extraTransports without double-counting linked places', () => {
  const trip = {
    id: 'trip_b',
    name: '大理四日游',
    city: '大理',
    centerLng: 100.2,
    centerLat: 25.6,
    zoom: 11,
    travelersCount: 2,
    travelers,
    startDate: '2026-10-01',
    places: [
      {
        id: 'h1',
        name: '海景民宿',
        category: 'hotel',
        priority: 'confirmed',
        lng: 100.2,
        lat: 25.6,
        address: '',
        visitMinutes: 0,
        cost: 500,
        bookingRequired: false,
        bookingNote: '',
        openingHours: '',
        notes: '',
        sourceUrl: '',
        images: [],
        createdAt: 1,
      },
      {
        id: 's1',
        name: '苍山索道',
        category: 'spot',
        priority: 'confirmed',
        lng: 100.1,
        lat: 25.7,
        address: '',
        visitMinutes: 120,
        cost: 180,
        bookingRequired: true,
        bookingNote: '',
        openingHours: '',
        notes: '',
        sourceUrl: '',
        images: [],
        createdAt: 2,
      },
    ],
    days: [
      {
        id: 'd1',
        dayNumber: 1,
        date: '2026-10-01',
        title: 'D1',
        color: '#4A6FA5',
        stops: [{ id: 'st1', placeId: 's1' }],
        segments: {},
        stayHotelId: 'h1',
        luggageNote: '',
        dayNote: '',
      },
    ],
    bookings: [
      {
        id: 'bk_hotel',
        title: '海景民宿 2晚连住',
        category: 'hotel',
        status: 'booked',
        date: '2026-10-01',
        cost: 1120,
        placeId: 'h1',
        dayId: 'd1',
        createdAt: 10,
      },
      {
        id: 'bk_ticket',
        title: '苍山索道套票',
        category: 'ticket',
        status: 'pending',
        date: '2026-10-01',
        cost: 340,
        placeId: 's1',
        dayId: 'd1',
        createdAt: 11,
      },
      {
        id: 'bk_cancelled',
        title: '已退订餐馆',
        category: 'restaurant',
        status: 'cancelled',
        date: '2026-10-01',
        cost: 999,
        createdAt: 12,
      },
    ],
    extraTransports: [
      {
        id: 'tr_1',
        kind: 'train',
        title: '昆明-大理高铁',
        date: '2026-10-01',
        depLocation: '昆明站',
        arrLocation: '大理站',
        cost: 290,
        createdAt: 13,
      },
    ],
    expenses: [],
    updatedAt: 1,
  };

  const est = calcBudgetEstimate(trip);
  // Hotel booking (1120) overrides stayHotelId rough estimate (500)
  assert.equal(est.hotelTotal, 1120);
  // Extra transport (290) included
  assert.equal(est.transportGroupTotal, 290);
  // Ticket booking (340) overrides s1 rough estimate (180*2=360); cancelled (999) ignored
  assert.equal(est.ticketFoodTotal, 340);
  assert.equal(est.grandTotal, 1750);

  // Only status === 'booked' items with cost > 0 show up as unrecorded actual expenses
  const unrecorded = findUnrecordedBookedItems(trip);
  assert.equal(unrecorded.length, 1);
  assert.equal(unrecorded[0].id, 'bk_hotel');

  const generated = buildExpenseFromBooking(unrecorded[0], trip);
  assert.equal(generated.bookingId, 'bk_hotel');
  assert.equal(generated.category, 'hotel');
  assert.equal(generated.amount, 1120);
  assert.equal(generated.paidBy, 'alice');
  assert.equal(generated.splitMode, 'equal');
  assert.equal(generated.splits?.length, 3);

  // When currentUserId matches a bound traveler, booking expense defaults paidBy to that traveler
  const tripWithBound = {
    ...trip,
    travelers: [
      { id: 'alice', name: 'Alice', color: '#4A6FA5', userId: 'usr_a' },
      { id: 'bob', name: 'Bob', color: '#B8925A', userId: 'usr_b' },
      { id: 'carol', name: 'Carol', color: '#C06C54' },
    ],
  };
  const generatedForBob = buildExpenseFromBooking(unrecorded[0], tripWithBound, 'usr_b');
  assert.equal(generatedForBob.paidBy, 'bob');

  // Once recorded, it is no longer flagged as unrecorded
  const afterRecord = findUnrecordedBookedItems({
    ...trip,
    expenses: [generated],
  });
  assert.equal(afterRecord.length, 0);
});
