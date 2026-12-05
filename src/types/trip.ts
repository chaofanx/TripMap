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
  /** Xiaohongshu guide tips / pitfall notes */
  notes: string;
  /** Xiaohongshu original post link */
  sourceUrl: string;
  /** Uploaded/pasted guide screenshot URLs */
  images: string[];
  /** For hotels: radius circles (in km) currently toggled on map, e.g. [1, 3] */
  radiusCircles?: number[];
  createdAt: number;
}

export interface RouteSegment {
  /** Keyed by `${fromStopId}__${toStopId}` within a day */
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
  /** Segments keyed by `${fromStopId}__${toStopId}` */
  segments: Record<string, RouteSegment>;
  /** PlaceId of the confirmed hotel staying tonight (null if none / last day return) */
  stayHotelId: string | null;
  /** Luggage storage / hotel switch arrangement note */
  luggageNote: string;
  /** Overall daily memo */
  dayNote: string;
}

export interface FlightInfo {
  flightNo: string;
  airline: string;
  date: string;
  depCity: string;
  depAirport: string;
  depIata: string;
  depTerminal?: string;
  depTime: string; // HH:mm
  arrCity: string;
  arrAirport: string;
  arrIata: string;
  arrTerminal?: string;
  arrTime: string; // HH:mm
  durationMinutes: number;
  cost?: number;
  source?: 'airlabs' | 'aviationstack' | 'parsed_text' | 'estimated' | 'manual';
  note?: string;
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
  startDate: string;
  places: PlaceItem[];
  days: TripDay[];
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
  /** Primary recommended: 高德 Web服务 Key (1 key only) */
  amapWebServiceKey: string;
  /** Optional fallback: 高德 Web端 (JS API) Key + 安全密钥 */
  amapJsKey: string;
  amapSecurityCode: string;
  /** Optional free flight schedule API key (AirLabs free 1000/month) */
  airlabsApiKey?: string;
  /** Optional free flight schedule API key (Aviationstack free 100/month) */
  aviationstackKey?: string;
  /** OpenAI Responses compatible endpoint, e.g. https://api.openai.com/v1 */
  llmBaseUrl?: string;
  /** Selected model id */
  llmModel?: string;
  /**
   * Write-only: only sent from the page to the local server when the user types a new key.
   * The server never sends it back; it reports llmApiKeyConfigured / llmApiKeyHint instead.
   */
  llmApiKey?: string;
  clearLlmApiKey?: boolean;
  llmApiKeyConfigured?: boolean;
  llmApiKeyHint?: string;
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
