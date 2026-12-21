import { z } from 'zod';
import { currencySchema, exchangeSchema, expenseFxSchema, lockedSettlementSchema } from './currency.ts';
import type { TripPlan } from './trip';

export const placeCategorySchema = z.enum(['spot', 'hotel', 'transport_hub', 'food', 'photo']);
const transportModeSchema = z.enum(['taxi', 'transit', 'walk', 'train', 'flight']);
export const expenseCategorySchema = z.enum([
  'food',
  'transport',
  'hotel',
  'ticket',
  'entertainment',
  'shopping',
  'other',
]);

const trainStopSchema = z.looseObject({
  stationName: z.string().max(100).default(''),
  arriveTime: z.string().max(20).default(''),
  startTime: z.string().max(20).default(''),
  arriveDayDiff: z.number().default(0),
  runningTime: z.string().max(100).optional(),
  stopoverTime: z.string().max(100).optional(),
});

const flightInfoSchema = z.looseObject({
  kind: z.enum(['flight', 'train']).optional(),
  flightNo: z.string().max(50).default(''),
  airline: z.string().max(200).default(''),
  date: z.string().max(100).default(''),
  depCity: z.string().max(200).default(''),
  depAirport: z.string().max(300).default(''),
  depIata: z.string().max(20).default(''),
  depTerminal: z.string().max(50).optional(),
  depTime: z.string().max(20).default(''),
  arrCity: z.string().max(200).default(''),
  arrAirport: z.string().max(300).default(''),
  arrIata: z.string().max(20).default(''),
  arrTerminal: z.string().max(50).optional(),
  arrTime: z.string().max(20).default(''),
  arriveDayDiff: z.number().optional(),
  durationMinutes: z.number().min(0).default(0),
  cost: z.number().optional(),
  seatInfo: z.string().max(200).optional(),
  stops: z.array(trainStopSchema).max(200).optional(),
  isReferenceSchedule: z.boolean().optional(),
  source: z
    .enum([
      'airlabs',
      'aviationstack',
      '12306',
      'amap_rail',
      'llm_parsed',
      'parsed_text',
      'estimated',
      'manual',
    ])
    .optional(),
  note: z.string().max(1000).optional(),
});

const placeSchema = z.looseObject({
  id: z.string().min(1).max(200),
  name: z.string().max(500).default(''),
  category: placeCategorySchema.default('spot'),
  priority: z.enum(['confirmed', 'candidate']).default('confirmed'),
  lng: z.number().min(-180).max(180),
  lat: z.number().min(-90).max(90),
  address: z.string().max(1000).default(''),
  district: z.string().max(200).optional(),
  visitMinutes: z.number().min(0).max(100000).default(0),
  cost: z.number().min(0).max(10000000).default(0),
  bookingRequired: z.boolean().default(false),
  bookingNote: z.string().max(2000).default(''),
  openingHours: z.string().max(500).default(''),
  notes: z.string().max(20000).default(''),
  sourceUrl: z.string().max(2048).default(''),
  images: z.array(z.string().max(2048)).max(200).default([]),
  radiusCircles: z.array(z.number()).max(50).optional(),
  createdAt: z.number().default(0),
});

const routeSegmentSchema = z.looseObject({
  mode: transportModeSchema.default('walk'),
  distanceMeters: z.number().min(0).default(0),
  durationMinutes: z.number().min(0).default(0),
  customDuration: z.boolean().optional(),
  cost: z.number().min(0).default(0),
  estimatedTaxiCost: z.number().optional(),
  transportNote: z.string().max(2000).default(''),
  autoSummary: z.string().max(2000).optional(),
  polyline: z.array(z.tuple([z.number(), z.number()])).max(10000).optional(),
  isRealRoute: z.boolean().optional(),
  modeUserSet: z.boolean().optional(),
  costUserSet: z.boolean().optional(),
  aiPlanned: z.boolean().optional(),
});

const dayStopSchema = z.looseObject({
  id: z.string().min(1).max(200),
  placeId: z.string().min(1).max(200),
  timeSlot: z.string().max(100).optional(),
  stopMemo: z.string().max(1000).optional(),
  locked: z.boolean().optional(),
  stayMinutes: z.number().min(0).optional(),
  aiPlanned: z.boolean().optional(),
});

const tripDaySchema = z.looseObject({
  id: z.string().min(1).max(200),
  dayNumber: z.number().int().min(0).max(1000).default(1),
  date: z.string().max(100).default(''),
  title: z.string().max(500).default(''),
  color: z.string().max(100).default(''),
  stops: z.array(dayStopSchema).max(1000).default([]),
  alternativeIds: z.array(z.string().max(200)).max(1000).optional(),
  segments: z.record(z.string().max(200), routeSegmentSchema).default({}),
  stayHotelId: z.string().max(200).nullable().default(null),
  luggageNote: z.string().max(2000).default(''),
  dayNote: z.string().max(5000).default(''),
});

const expenseSplitModeSchema = z.enum(['equal', 'exact', 'shares', 'personal']);

const expenseSplitEntrySchema = z.looseObject({
  travelerId: z.string().min(1).max(200),
  amount: z.number().min(0).max(10000000).default(0),
  share: z.number().min(0).max(100000).optional(),
});

const travelerSchema = z.looseObject({
  id: z.string().min(1).max(200),
  name: z.string().max(100).default(''),
  color: z.string().max(40).default('#4A6FA5'),
  note: z.string().max(200).optional(),
  userId: z.string().max(200).optional(),
});

const settlementSchema = z.looseObject({
  id: z.string().min(1).max(200),
  fromId: z.string().min(1).max(200),
  toId: z.string().min(1).max(200),
  amount: z.number().nonnegative().max(Number.MAX_SAFE_INTEGER / 100).default(0),
  currency: currencySchema.optional(),
  settledAt: z.number().default(0),
  note: z.string().max(500).optional(),
});

export const transportKindSchema = z.enum(['flight', 'train', 'car', 'bus', 'ferry', 'other']);

export const bookingCategorySchema = z.enum(['hotel', 'ticket', 'restaurant', 'transport', 'activity', 'other']);

export const bookingStatusSchema = z.enum(['pending', 'booked', 'cancelled']);

const extraTransportSchema = z.looseObject({
  id: z.string().min(1).max(200),
  kind: transportKindSchema.default('train'),
  title: z.string().max(300).default(''),
  carrier: z.string().max(200).optional(),
  code: z.string().max(100).optional(),
  date: z.string().max(100).default(''),
  depTime: z.string().max(20).optional(),
  arrTime: z.string().max(20).optional(),
  arriveDayDiff: z.number().int().min(0).max(30).optional(),
  depLocation: z.string().max(300).default(''),
  arrLocation: z.string().max(300).default(''),
  durationMinutes: z.number().min(0).max(100000).optional(),
  cost: z.number().min(0).max(10000000).optional(),
  bookingRef: z.string().max(200).optional(),
  seatInfo: z.string().max(200).optional(),
  dayId: z.string().max(200).optional(),
  note: z.string().max(2000).optional(),
  createdAt: z.number().default(0),
});

const bookingItemSchema = z.looseObject({
  id: z.string().min(1).max(200),
  title: z.string().max(300).default(''),
  category: bookingCategorySchema.default('other'),
  status: bookingStatusSchema.default('pending'),
  remindAt: z.string().max(40).optional(),
  date: z.string().max(100).optional(),
  time: z.string().max(20).optional(),
  endDate: z.string().max(100).optional(),
  confirmationNo: z.string().max(200).optional(),
  provider: z.string().max(200).optional(),
  cost: z.number().min(0).max(10000000).optional(),
  url: z.string().max(2048).optional(),
  note: z.string().max(5000).optional(),
  images: z.array(z.string().max(2048)).max(50).optional(),
  placeId: z.string().max(200).optional(),
  dayId: z.string().max(200).optional(),
  createdAt: z.number().default(0),
});

const checklistItemSchema = z.looseObject({
  id: z.string().min(1).max(200),
  text: z.string().max(500).default(''),
  done: z.boolean().default(false),
  assigneeId: z.string().max(200).optional(),
  quantity: z.string().max(100).optional(),
  note: z.string().max(1000).optional(),
});

const checklistGroupSchema = z.looseObject({
  id: z.string().min(1).max(200),
  title: z.string().max(200).default(''),
  icon: z.string().max(40).optional(),
  items: z.array(checklistItemSchema).max(500).default([]),
});

const expenseSchema = z.looseObject({
  fx: expenseFxSchema.optional(),
  settled: lockedSettlementSchema.optional(),
  id: z.string().min(1).max(200),
  category: expenseCategorySchema.default('other'),
  customIcon: z.string().max(100).optional(),
  amount: z.number().min(0).max(10000000).default(0),
  date: z.string().max(20).default(''),
  time: z.string().max(20).default(''),
  dayId: z.string().max(200).optional(),
  placeId: z.string().max(200).optional(),
  bookingId: z.string().max(200).optional(),
  note: z.string().max(500).optional(),
  paidBy: z.string().max(200).optional(),
  splitMode: expenseSplitModeSchema.optional(),
  splits: z.array(expenseSplitEntrySchema).max(100).optional(),
  createdAt: z.number().default(0),
});

/**
 * Lenient runtime schema for a stored trip. Unknown fields pass through and
 * legacy records missing newer fields receive safe defaults.
 */
export const tripPlanSchema = z.looseObject({
  id: z.string().min(1).max(200),
  name: z.string().max(500).default('未命名行程'),
  departureCity: z.string().max(200).optional(),
  outboundFlight: flightInfoSchema.nullable().optional(),
  returnFlight: flightInfoSchema.nullable().optional(),
  city: z.string().max(200).default(''),
  cities: z.array(z.string().max(200)).max(50).optional(),
  centerLng: z.number().min(-180).max(180).default(105),
  centerLat: z.number().min(-90).max(90).default(35),
  zoom: z.number().min(1).max(25).default(5),
  travelersCount: z.number().int().min(1).max(1000).default(2),
  travelers: z.array(travelerSchema).max(100).optional(),
  startDate: z.string().max(100).default(''),
  places: z.array(placeSchema).max(10000).default([]),
  days: z.array(tripDaySchema).max(1000).default([]),
  placeVotes: z.record(z.string().min(1).max(200), z.array(z.string().min(1).max(200))).optional(),
  stopArrivals: z.record(z.string().min(1).max(200), z.number().int().nonnegative()).optional(),
  expenses: z.array(expenseSchema).max(10000).optional(),
  exchange: exchangeSchema.optional(),
  settlements: z.array(settlementSchema).max(5000).optional(),
  extraTransports: z.array(extraTransportSchema).max(500).optional(),
  bookings: z.array(bookingItemSchema).max(1000).optional(),
  checklists: z.array(checklistGroupSchema).max(100).optional(),
  updatedAt: z.number().default(0),
});

/** Validated, default-filled trip payload. */
export type ParsedTripPlan = z.infer<typeof tripPlanSchema>;
export type _TripPlanCompatibility = TripPlan extends ParsedTripPlan ? true : never;

/** Parse a stored trip row leniently; unreadable legacy rows are kept as-is. */
export function normalizeStoredTrip(data: unknown): Record<string, unknown> {
  const parsed = tripPlanSchema.safeParse(data);
  if (parsed.success) {
    return parsed.data;
  }
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    return data as Record<string, unknown>;
  }
  return {};
}
