import type { Currency, Exchange, ExpenseFx, LockedSettlement } from './currency';
export type PlaceCategory = 'spot' | 'hotel' | 'transport_hub' | 'food' | 'photo';

export type PlacePriority = 'confirmed' | 'candidate';

export type TransportMode = 'taxi' | 'transit' | 'walk' | 'train' | 'flight';

export interface PlaceItem {
  id: string;
  name: string;
  category: PlaceCategory;
  priority: PlacePriority;
  lng: number; // GCJ-02 longitude
  lat: number; // GCJ-02 latitude
  address: string;
  district?: string;
  /** Suggested visit duration in minutes (mostly for spots/food/photo) */
  visitMinutes: number;
  /** Ticket / average food / per-night hotel cost in RMB */
  cost: number;
  /** Whether advance reservation is required */
  bookingRequired: boolean;
  /** Specific reservation reminder, e.g. "提前3天公众号预约，周一闭馆" */
  bookingNote: string;
  /** Opening hours */
  openingHours: string;
  /** Travel-guide tips and notes. */
  notes: string;
  /** Original guide URL. */
  sourceUrl: string;
  /** Uploaded/pasted guide screenshot URLs */
  images: string[];
  /** For hotels: radius circles (in km) currently toggled on map, e.g. [1, 3] */
  radiusCircles?: number[];
  createdAt: number;
}

export interface RouteSegment {
  mode: TransportMode;
  /** Distance in meters */
  distanceMeters: number;
  /** Estimated or custom duration in minutes */
  durationMinutes: number;
  /** Whether durationMinutes was manually overridden by user */
  customDuration?: boolean;
  /** Transport cost in RMB (e.g. taxi fare, train ticket, flight) */
  cost: number;
  /** Estimated taxi fare from AMap if available */
  estimatedTaxiCost?: number;
  /** Train/flight number, subway line summary, or transfer notes */
  transportNote: string;
  /** Transit route summary auto-fetched from AMap (e.g. "地铁2号线 → 1号线") */
  autoSummary?: string;
  /** Real route geometry [[lat, lng], ...] in GCJ-02 if fetched from AMap */
  polyline?: [number, number][];
  /** Whether calculated from real AMap API vs straight-line fallback */
  isRealRoute?: boolean;
  /** True once the user picked the transport mode by hand (AI planner must not override) */
  modeUserSet?: boolean;
  /** Undefined on legacy segments with unknown cost provenance. */
  costUserSet?: boolean;
  /** True when mode/note were filled by the AI day planner */
  aiPlanned?: boolean;
}

export interface DayStop {
  /** Unique stop instance ID (allows same hotel/airport to appear at start & end of day) */
  id: string;
  placeId: string;
  /** Optional time tag or brief slot note like "09:30" or "上午" */
  timeSlot?: string;
  /** Optional stop-specific memo */
  stopMemo?: string;
  locked?: boolean;
  /** Per-day override of how long to stay here (minutes); falls back to place.visitMinutes */
  stayMinutes?: number;
  /** True when timeSlot / stayMinutes / stopMemo were filled by the AI day planner (so a re-plan may replace them) */
  aiPlanned?: boolean;
}

/** Effective minutes spent at a stop on a given day */
export function getStopMinutes(
  stop: Pick<DayStop, 'stayMinutes'>,
  place?: Pick<PlaceItem, 'visitMinutes'> | null
): number {
  if (typeof stop.stayMinutes === 'number' && stop.stayMinutes >= 0) {
    return stop.stayMinutes;
  }
  return place?.visitMinutes || 0;
}

export interface TripDay {
  id: string;
  dayNumber: number;
  /** Optional date string e.g. "2027-01-01" */
  date: string;
  /** Custom theme title e.g. "古城西街暴走 & 寺庙祈福" */
  title: string;
  /** Color hex for map route & numbered pins */
  color: string;
  /** Ordered stops visited on this day */
  stops: DayStop[];
  alternativeIds?: string[];
  /** Segments keyed by `${fromStopId}__${toStopId}` */
  segments: Record<string, RouteSegment>;
  /** PlaceId of the confirmed hotel staying tonight (null if none / last day return) */
  stayHotelId: string | null;
  /** Luggage storage / hotel switch arrangement note */
  luggageNote: string;
  /** Overall daily memo */
  dayNote: string;
}

export type BigTransportKind = 'flight' | 'train';

export interface TrainStopInfo {
  stationName: string;
  arriveTime: string; // HH:mm or '----'
  startTime: string; // HH:mm or '----'
  arriveDayDiff: number; // 0 = same day, 1 = +1 day, etc.
  runningTime?: string;
  stopoverTime?: string;
}

export interface FlightInfo {
  /** 'flight' (default when omitted for backward compatibility) or 'train' */
  kind?: BigTransportKind;
  /** Flight number (e.g. MU5655) or Train number (e.g. G1654) */
  flightNo: string;
  /** Airline name or Train type label (e.g. 高速动车) */
  airline: string;
  date: string;
  depCity: string;
  /** Departure airport or train station name */
  depAirport: string;
  /** Airport IATA code (empty for train) */
  depIata: string;
  /** Airport terminal (T2) or train gate / waiting hall */
  depTerminal?: string;
  depTime: string; // HH:mm
  arrCity: string;
  /** Arrival airport or train station name */
  arrAirport: string;
  /** Airport IATA code (empty for train) */
  arrIata: string;
  /** Airport terminal (T2) or train exit note */
  arrTerminal?: string;
  arrTime: string; // HH:mm
  /** Days offset on arrival (0 = same day, 1 = +1 day, 2 = +2 days) */
  arriveDayDiff?: number;
  durationMinutes: number;
  cost?: number;
  /** Train seat / coach info (e.g. "05车12F 二等座") */
  seatInfo?: string;
  /** Optional full stop list from 12306 for re-picking boarding/alighting stations */
  stops?: TrainStopInfo[];
  /** True when the result uses a reference schedule rather than the requested date. */
  isReferenceSchedule?: boolean;
  source?:
    | 'airlabs'
    | 'aviationstack'
    | '12306'
    | 'amap_rail'
    | 'llm_parsed'
    | 'parsed_text'
    | 'estimated'
    | 'manual';
  note?: string;
}

export type BigTransportInfo = FlightInfo;

export function isTrainTransport(
  info?: Pick<FlightInfo, 'kind'> | null
): boolean {
  return info?.kind === 'train';
}

export function getTransportEmoji(
  info?: Pick<FlightInfo, 'kind'> | null
): string {
  return isTrainTransport(info) ? '🚄' : '✈️';
}

export function getTransportTypeLabel(
  info?: Pick<FlightInfo, 'kind'> | null
): string {
  return isTrainTransport(info) ? '火车' : '航班';
}

export type ExpenseCategory =
  | 'food'
  | 'transport'
  | 'hotel'
  | 'ticket'
  | 'entertainment'
  | 'shopping'
  | 'other';

export type TripWorkspaceTab =
  | 'plan'
  | 'transports'
  | 'bookings'
  | 'lists'
  | 'costs';

export type TripRole = 'owner' | 'admin' | 'member';

export interface TripTraveler {
  id: string;
  name: string;
  /** Soft accent hex color for avatar pill */
  color: string;
  /** Optional remark/role, e.g. "开车 / 管账 / 不吃辣 / 儿童" */
  note?: string;
  /** Optional linked workspace User id */
  userId?: string;
}

export type ExpenseSplitMode = 'equal' | 'exact' | 'shares' | 'personal';

export interface ExpenseSplitEntry {
  travelerId: string;
  /** Allocated share in the expense currency, rounded to 2 decimal places */
  amount: number;
  /** Optional weight/share count when splitMode === 'shares' */
  share?: number;
}

export interface TripExpense {
  id: string;
  category: ExpenseCategory;
  /** Optional custom emoji icon when category === 'other' */
  customIcon?: string;
  /** Original amount and rate. Domestic expenses are denominated in CNY. */
  fx?: ExpenseFx;
  /** Optional locked actual settled amount in the trip settlement currency at entry time. */
  settled?: LockedSettlement;
  amount: number;
  /** YYYY-MM-DD */
  date: string;
  /** HH:mm */
  time: string;
  /** Optional linked TripDay id */
  dayId?: string;
  /** Optional linked PlaceItem id */
  placeId?: string;
  /** Optional linked TripBookingItem id */
  bookingId?: string;
  /** Optional description or memo */
  note?: string;
  /** Optional traveler id who paid for this expense */
  paidBy?: string;
  /** Optional split strategy across travelers */
  splitMode?: ExpenseSplitMode;
  /** Optional per-traveler split breakdown */
  splits?: ExpenseSplitEntry[];
  createdAt: number;
}

export interface TripSettlement {
  id: string;
  /** Traveler id who transfers money */
  fromId: string;
  /** Traveler id who receives money */
  toId: string;
  currency?: Currency;
  amount: number;
  settledAt: number;
  note?: string;
}

export type ExtraTransportKind =
  | 'flight'
  | 'train'
  | 'car'
  | 'bus'
  | 'ferry'
  | 'other';

export interface TripTransportLeg {
  id: string;
  kind: ExtraTransportKind;
  title: string;
  carrier?: string;
  code?: string;
  date: string;
  depTime?: string;
  arrTime?: string;
  arriveDayDiff?: number;
  depLocation: string;
  arrLocation: string;
  durationMinutes?: number;
  cost?: number;
  bookingRef?: string;
  seatInfo?: string;
  dayId?: string;
  note?: string;
  createdAt: number;
}

export type BookingCategory =
  | 'hotel'
  | 'ticket'
  | 'restaurant'
  | 'transport'
  | 'activity'
  | 'other';

export type BookingStatus = 'pending' | 'booked' | 'cancelled';

export interface TripBookingItem {
  id: string;
  title: string;
  category: BookingCategory;
  status: BookingStatus;
  /** 北京时间 YYYY-MM-DDTHH:mm */
  remindAt?: string;
  date?: string;
  time?: string;
  endDate?: string;
  confirmationNo?: string;
  provider?: string;
  cost?: number;
  url?: string;
  note?: string;
  images?: string[];
  placeId?: string;
  dayId?: string;
  createdAt: number;
}

export interface TripChecklistItem {
  id: string;
  text: string;
  done: boolean;
  assigneeId?: string;
  quantity?: string;
  note?: string;
}

export interface TripChecklistGroup {
  id: string;
  title: string;
  icon?: string;
  items: TripChecklistItem[];
}

export interface TripPlan {
  id: string;
  name: string;
  /** Departure city e.g. "上海" */
  departureCity?: string;
  /** Outbound flight / big transport from departure city */
  outboundFlight?: FlightInfo | null;
  /** Return flight / big transport back to departure city */
  returnFlight?: FlightInfo | null;
  /** Primary city (kept for backward compatibility) */
  city: string;
  /** 1 to 5 destination cities for single-city or multi-city joint trips */
  cities?: string[];
  centerLng: number;
  centerLat: number;
  zoom: number;
  travelersCount: number;
  /** Named travelers participating in the trip (used by per-person expenses & checklists) */
  travelers?: TripTraveler[];
  startDate: string;
  places: PlaceItem[];
  days: TripDay[];
  placeVotes?: Record<string, string[]>;
  stopArrivals?: Record<string, number>;
  /** Rates frozen when the trip settlement currency is changed. */
  exchange?: Exchange;
  expenses?: TripExpense[];
  /** Recorded settlement transfers between travelers */
  settlements?: TripSettlement[];
  /** Extra inter-city or custom transport legs beyond outbound/return */
  extraTransports?: TripTransportLeg[];
  /** Dedicated reservation / booking records */
  bookings?: TripBookingItem[];
  /** Multi-group trip checklists (packing, pre-trip todos, shopping, etc.) */
  checklists?: TripChecklistGroup[];
  updatedAt: number;
}

export interface PlanPrefs {
  dayStart: string; // HH:mm
  dayEnd: string; // HH:mm
  lunchStart: string;
  lunchEnd: string;
  dinnerStart: string;
  dinnerEnd: string;
  pace: 'relaxed' | 'normal' | 'packed';
  transportPref: 'prefer_walk' | 'balanced' | 'prefer_taxi';
  /** Free text, e.g. "带老人小孩、不吃辣" */
  extraNotes: string;
}

export const DEFAULT_PLAN_PREFS: PlanPrefs = {
  dayStart: '09:00',
  dayEnd: '21:00',
  lunchStart: '12:00',
  lunchEnd: '13:30',
  dinnerStart: '18:00',
  dinnerEnd: '19:30',
  pace: 'normal',
  transportPref: 'balanced',
  extraNotes: '',
};

export interface AmapConfig {
  /** Primary recommended: 高德 Web服务 Key (write-only; server never sends it back) */
  amapWebServiceKey: string;
  /** True when the server has a configured Amap WebService Key */
  amapWebServiceConfigured?: boolean;
  amapWebServiceKeyHint?: string;
  /** Optional fallback: 高德 Web端 (JS API) Key + 安全密钥 (needed by browser SDK) */
  amapJsKey: string;
  amapSecurityCode: string;
  /** Optional AirLabs flight schedule API key (write-only). */
  airlabsApiKey?: string;
  airlabsApiKeyConfigured?: boolean;
  airlabsApiKeyHint?: string;
  /** Optional Aviationstack flight schedule API key (write-only). */
  aviationstackKey?: string;
  aviationstackKeyConfigured?: boolean;
  aviationstackKeyHint?: string;
  /** True when the server has a configured flight API key */
  flightApiConfigured?: boolean;
  /** True when keys are shared from admin and current user is read-only for API keys */
  sharedByAdmin?: boolean;
  /** OpenAI Responses compatible endpoint, e.g. https://api.openai.com/v1 */
  llmBaseUrl?: string;
  /** Selected model id */
  llmModel?: string;
  /**
   * Write-only: only sent from the page to the server when the user types a new key.
   * The server never sends it back; it reports llmApiKeyConfigured / llmApiKeyHint instead.
   */
  llmApiKey?: string;
  clearLlmApiKey?: boolean;
  llmApiKeyConfigured?: boolean;
  llmApiKeyHint?: string;
  qianfanApiKey?: string;
  jevBaseUrl?: string;
  jevModel?: string;
  jevApiKey?: string;
  clearQianfanApiKey?: boolean;
  clearJevApiKey?: boolean;
  qianfanApiKeyConfigured?: boolean;
  jevApiKeyConfigured?: boolean;
  jevEnableImages?: boolean;
  qianfanApiKeyHint?: string;
  jevApiKeyHint?: string;
  /** Optional Unsplash Access Key fallback for city cover images (write-only) */
  unsplashAccessKey?: string;
  unsplashAccessKeyHint?: string;
  /** True when the server has a configured Unsplash Access Key */
  unsplashConfigured?: boolean;
  planPrefs?: PlanPrefs;
}

export interface AppStatePayload {
  trips: TripPlan[];
  activeTripId: string;
  config: AmapConfig;
}

export interface SearchPoiResult {
  id: string;
  name: string;
  address: string;
  district: string;
  city: string;
  lng: number;
  lat: number;
  category: PlaceCategory;
  rawType?: string;
  cost?: number;
  source: 'amap' | 'amap_js' | 'osm' | 'preset';
}
