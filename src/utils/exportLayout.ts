import {
  getStopMinutes,
  type DayStop,
  type PlaceCategory,
  type PlaceItem,
  type RouteSegment,
  type TripDay,
  type TripPlan,
} from '../types/trip.ts';
import { alternativeNames } from './alternatives.ts';

export type CardSpan = 'quarter' | 'wide';
export type CardSizeOverride = 'auto' | CardSpan;
export type ExportDetailMode = 'full' | 'compact' | 'routes';
export type PrintLayout = 'cards' | 'single' | 'duplex' | 'journal-single' | 'journal-duplex';
export type JournalPaperSize = 'a6' | 'a5';
export type JournalLeftStyle = 'frame' | 'grid' | 'minimal';
export type PrintColorTheme = 'eco' | 'mono' | 'vivid';
export type DayPagination = 'daily' | 'continuous';

/** Standard A4 Portrait @ 96 CSS DPI (210mm x 297mm) */
export const A4_WIDTH_PX = 794;
export const A4_HEIGHT_PX = 1123;
export const A4_HALF_W = 397;
export const A4_TOP_H = 561;
export const A4_BOT_H = 562;

/** Standard A4 Landscape @ 96 CSS DPI (297mm x 210mm) */
export const A4_LANDSCAPE_WIDTH_PX = A4_HEIGHT_PX;
export const A4_LANDSCAPE_HEIGHT_PX = A4_WIDTH_PX;
/** 30 + 18 === BOOKLET_PADDING * 2 (48px), preserving exact 349x495 inner card dimensions. */
export const JOURNAL_SPINE_PAD = 30;
export const JOURNAL_OUTER_PAD = 18;
export const A5_PANEL_SCALE = A4_TOP_H / A4_HALF_W;

export interface ExportLayoutOptions {
  layout?: PrintLayout;
  paperSize?: JournalPaperSize;
  pagination?: DayPagination;
  /** Unscaled stop content heights by day and stop order in the filtered itinerary. */
  stopHeights?: ReadonlyMap<string, number[]>;
  categories?: PlaceCategory[];
  detailMode: ExportDetailMode;
  showCutLines: boolean;
  showMemoBox: boolean;
  showCost: boolean;
  /** Keyed by 'overview' or day.id */
  sizeOverrides: Record<string, CardSizeOverride>;
}

export interface DayCardStopEntry {
  stop: DayStop;
  place: PlaceItem;
  /** 1-based index within the entire day */
  orderNumber: number;
  /** Segment from previous stop into this stop (used at top of right column or continuation card) */
  incomingSegment: RouteSegment | null;
  /** Segment from this stop to the next stop */
  outgoingSegment: RouteSegment | null;
  estimatedHeight: number;
}

export interface OverviewCardData {
  kind: 'overview';
  cardKey: 'overview';
  span: CardSpan;
  autoSpan: CardSpan;
  partIndex: number;
  totalParts: number;
  /** Only on part 0: show title, flights, and compact day index */
  showHeaderMeta: boolean;
  indexDays: TripDay[];
  /** Booking alerts slice for this card */
  bookingAlerts: PlaceItem[];
  /** Optional split of booking alerts into left/right when span === 'wide' and partIndex > 0 */
  rightAlerts?: PlaceItem[];
}

export interface DayCardData {
  kind: 'day';
  cardKey: string;
  day: TripDay;
  footer: string;
  span: CardSpan;
  autoSpan: CardSpan;
  partIndex: number;
  totalParts: number;
  stayHotel: PlaceItem | null;
  visitMinutes: number;
  transitMinutes: number;
  /** Stops rendered in left/single column */
  leftStops: DayCardStopEntry[];
  /** Stops rendered in right column (only non-empty when span === 'wide') */
  rightStops: DayCardStopEntry[];
  /** Whether to show dayNote at the end of this part (last part only) */
  showDayNote: boolean;
}

interface ContinuousCard {
  kind: 'continuous';
  span: 'quarter';
  sections: DayCardData[];
}

export type PrintableCard = OverviewCardData | DayCardData | ContinuousCard;

// Numbers refer to the body only. Covers and padding never consume a folio.
type BookletPanel = 'front' | 'back' | 'blank' | number;

interface BookletSpread {
  kind: 'spread';
  layer: number;
  side: '正' | '反';
  left: BookletPanel;
  right: BookletPanel;
}

export type JournalPanel =
  | { kind: 'front'; spine: 'left' }
  | { kind: 'back'; spine: 'right' }
  | { kind: 'body'; pageNumber: number; spine: 'left' }
  | { kind: 'leftNote'; forPage: number; spine: 'right' }
  | { kind: 'blank' };

export interface JournalRow {
  kind: 'journal';
  side: '正' | '反';
  left: JournalPanel;
  right: JournalPanel;
}

export type A4PageRow =
  | BookletSpread
  | JournalRow
  | { kind: 'pair'; left: PrintableCard; right: PrintableCard | null }
  | { kind: 'wide'; card: PrintableCard };

export interface A4SheetPage {
  pageNumber: number;
  totalPages: number;
  orientation?: 'portrait' | 'landscape';
  rows: [A4PageRow, A4PageRow | null];
}

export interface CardControlMeta {
  cardKey: string;
  label: string;
  color: string;
  autoSpan: CardSpan;
  effectiveSpan: CardSpan;
  override: CardSizeOverride;
  partCount: number;
}

export interface BuiltA4Plan {
  trip: TripPlan;
  cards: PrintableCard[];
  pages: A4SheetPage[];
  controls: CardControlMeta[];
}

/** Weighted character length: CJK = 1, ASCII = 0.56 */
function weightedLength(text: string): number {
  let len = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    len += code > 0x7f ? 1 : 0.56;
  }
  return len;
}

function estimateLines(text: string | undefined, charsPerLine: number): number {
  if (!text?.trim()) return 0;
  const paragraphs = text.split(/\r?\n/);
  let lines = 0;
  for (const p of paragraphs) {
    lines += Math.max(1, Math.ceil(weightedLength(p.trim()) / charsPerLine));
  }
  return lines;
}

export const BOOKLET_PADDING = 24;
export const FOLIO_HEIGHT = 18;

export function isJournalLayout(layout?: PrintLayout): layout is 'journal-single' | 'journal-duplex' {
  return layout === 'journal-single' || layout === 'journal-duplex';
}

function isBooklet(options: ExportLayoutOptions) {
  return options.layout === 'single' || options.layout === 'duplex' || isJournalLayout(options.layout);
}

function getCardInnerHeight(options: ExportLayoutOptions): number {
  if (isBooklet(options)) return A4_TOP_H - BOOKLET_PADDING * 2 - FOLIO_HEIGHT;
  return A4_TOP_H - (options.showCutLines ? 40 : 24);
}

export function routeNote(segment: RouteSegment, mode: ExportDetailMode) {
  // Taxi and walking summaries are generic estimates and may include a fare.
  const summary = segment.mode === 'transit' && segment.isRealRoute !== false
    ? segment.autoSummary?.trim() : '';
  const note = segment.transportNote?.trim();
  if (mode === 'routes') {
    if (segment.mode === 'taxi' || segment.mode === 'walk') return '';
    return summary || (segment.aiPlanned ? '' : note);
  }
  return note || summary;
}

function estimateStopBlockHeight(
  stop: DayStop,
  place: PlaceItem,
  options: ExportLayoutOptions,
  charsPerLine: number
): number {
  const titleParts = [
    stop.timeSlot ? `[${stop.timeSlot}] ` : '',
    place.name,
    getStopMinutes(stop, place) > 0 ? ' · 1h30m' : '',
    options.showCost && place.cost > 0 && place.category !== 'hotel'
      ? ` · ¥${place.cost}`
      : '',
  ].join('');

  const titleLines = Math.max(1, estimateLines(titleParts, charsPerLine));
  let h = titleLines * 16 + 9;

  if (options.detailMode === 'full') {
    if (place.openingHours?.trim()) {
      h += estimateLines(place.openingHours, charsPerLine - 2) * 13 + 3;
    }
    if (stop.stopMemo?.trim()) {
      h += estimateLines(stop.stopMemo, charsPerLine - 3) * 13 + 9;
    }
    if (place.notes?.trim()) {
      h += estimateLines(place.notes, charsPerLine - 3) * 13 + 9;
    }
  }

  return h;
}

function segmentHeight(segment: RouteSegment, options: ExportLayoutOptions, charsPerLine: number) {
  const note = routeNote(segment, options.detailMode);
  const lines = estimateLines(`打车 12.5km · 约30m (${note || ''})`, charsPerLine - 3);
  return 23 + (lines - 1) * 13;
}

function splitStopsIntoBalancedColumns(
  entries: DayCardStopEntry[],
  colCapacity: number,
  extraEndHeight: number
): { left: DayCardStopEntry[]; right: DayCardStopEntry[] } {
  if (entries.length <= 1) {
    return { left: entries, right: [] };
  }

  const totalH =
    entries.reduce((acc, e) => acc + e.estimatedHeight, 0) + extraEndHeight;
  const targetLeft = Math.min(colCapacity, totalH / 2);

  let bestSplit = 1;
  let bestScore = Number.POSITIVE_INFINITY;

  for (let i = 1; i < entries.length; i++) {
    const leftH = entries
      .slice(0, i)
      .reduce((acc, e) => acc + e.estimatedHeight, 0);
    // Right column may render a compact incoming connector (+18px)
    const rightIncoming = entries[i]?.incomingSegment ? 18 : 0;
    const rightH =
      rightIncoming +
      entries.slice(i).reduce((acc, e) => acc + e.estimatedHeight, 0) +
      extraEndHeight;

    const overflowPenalty =
      (leftH > colCapacity ? (leftH - colCapacity) * 10 : 0) +
      (rightH > colCapacity ? (rightH - colCapacity) * 10 : 0);
    const balanceDiff = Math.abs(leftH - targetLeft) + Math.abs(leftH - rightH) * 0.5;
    const score = overflowPenalty + balanceDiff;

    if (score < bestScore) {
      bestScore = score;
      bestSplit = i;
    }
  }

  return {
    left: entries.slice(0, bestSplit),
    right: entries.slice(bestSplit),
  };
}

function prepareDay(
  day: TripDay,
  placeById: Record<string, PlaceItem>,
  options: ExportLayoutOptions
) {
  const stayHotel = day.stayHotelId ? placeById[day.stayHotelId] ?? null : null;

  let visitMinutes = 0;
  let transitMinutes = 0;
  day.stops.forEach((s) => {
    visitMinutes += getStopMinutes(s, placeById[s.placeId]);
  });
  for (let i = 0; i < day.stops.length - 1; i++) {
    transitMinutes +=
      day.segments[`${day.stops[i].id}__${day.stops[i + 1].id}`]
        ?.durationMinutes || 0;
  }

  const hotelBarLines =
    (stayHotel ? 1 : 0) + (day.luggageNote?.trim() ? 1 : 0);
  const hotelBarH = hotelBarLines > 0 ? hotelBarLines * 17 + 12 : 0;
  const quarterChars = options.detailMode === 'full' ? 27 : 24;

  const buildEntries = (charsPerLine: number): DayCardStopEntry[] => {
    const continuous = options.pagination === 'continuous';
    const heights = continuous ? options.stopHeights?.get(day.id) : undefined;
    return day.stops.map((stop, idx) => {
      const place = placeById[stop.placeId];
      const prev = day.stops[idx - 1];
      const next = day.stops[idx + 1];
      const incomingSegment = prev
        ? day.segments[`${prev.id}__${stop.id}`] ?? null
        : null;
      const outgoingSegment = next
        ? day.segments[`${stop.id}__${next.id}`] ?? null
        : null;

      // In continuous flow a connection travels with its destination on page breaks.
      const segment = continuous ? incomingSegment : outgoingSegment;
      const height = heights?.[idx];
      const content = height ? height + 5 : estimateStopBlockHeight(stop, place, options, charsPerLine);
      return {
        stop, place, orderNumber: idx + 1, incomingSegment, outgoingSegment,
        estimatedHeight: content + (segment ? segmentHeight(segment, options, charsPerLine) : continuous ? 0 : 4),
      };
    });
  };

  const quarterEntries = buildEntries(quarterChars);
  const names = alternativeNames(day, placeById);
  const footer = [
    day.dayNote?.trim() && `今日备忘 · ${day.dayNote.trim()}`,
    names && `当天备选 · ${names}`,
  ].filter(Boolean).join('\n');
  const dayNoteQuarterH = footer
    ? estimateLines(footer, quarterChars - 2) * 14 + 16
    : 0;
  return { stayHotel, visitMinutes, transitMinutes, hotelBarH, footer, dayNoteQuarterH, quarterEntries, buildEntries };
}

// Each section carries its own day heading. Keep it with at least one stop,
// reserve a single memo strip per page, and only print a day's footer once.
function buildContinuousDays(
  days: TripDay[],
  places: Record<string, PlaceItem>,
  options: ExportLayoutOptions
): ContinuousCard[] {
  const pages: ContinuousCard[] = [];
  const capacity = getCardInnerHeight(options) - (options.showMemoBox ? 42 : 0) - 8;
  let remaining = 0;

  for (const day of days) {
    const { stayHotel, visitMinutes, transitMinutes, hotelBarH, footer, dayNoteQuarterH,
      quarterEntries: entries } = prepareDay(day, places, options);
    const parts: DayCardData[] = [];
    const stopHeight = (i: number) => (entries[i]?.estimatedHeight ?? 22)
      + (i >= entries.length - 1 ? dayNoteQuarterH : 0);
    let cursor = 0;

    do {
      // Header, hotel/luggage on the first section, body padding and borders.
      const overhead = (cursor === 0 ? 44 + hotelBarH : 40) + 20;
      if (remaining < 8 + overhead + stopHeight(cursor)) {
        pages.push({ kind: 'continuous', span: 'quarter', sections: [] });
        remaining = capacity;
      } else {
        remaining -= 8; // space between days
      }

      remaining -= overhead;
      const start = cursor;
      // Always advance for a single oversized stop or an empty day.
      do {
        remaining -= stopHeight(cursor);
        cursor++;
      } while (cursor < entries.length && stopHeight(cursor) <= remaining);

      const section: DayCardData = {
        kind: 'day', cardKey: day.id, day, span: 'quarter', autoSpan: 'quarter',
        partIndex: parts.length, totalParts: 1, stayHotel, visitMinutes, transitMinutes,
        leftStops: entries.slice(start, cursor), rightStops: [],
        footer, showDayNote: cursor >= entries.length && Boolean(footer),
      };
      parts.push(section);
      pages[pages.length - 1].sections.push(section);
      if (cursor < entries.length) remaining = 0;
    } while (cursor < entries.length);
    for (const part of parts) part.totalParts = parts.length;
  }
  return pages;
}

function buildDayCards(
  day: TripDay,
  placeById: Record<string, PlaceItem>,
  options: ExportLayoutOptions
): { cards: DayCardData[]; meta: CardControlMeta } {
  const { stayHotel, visitMinutes, transitMinutes, hotelBarH, footer, dayNoteQuarterH,
    quarterEntries, buildEntries } = prepareDay(day, placeById, options);
  const wideColChars = 27;
  const cardInnerH = getCardInnerHeight(options);
  const memoH = options.showMemoBox ? 42 : 0;
  const part1HeaderH = 44;
  const contHeaderH = 36;
  const bodyChromeH = 18 + 18; // vertical padding + conservative safety buffer

  const quarterPart1Cap = Math.max(
    180,
    cardInnerH - part1HeaderH - hotelBarH - memoH - bodyChromeH
  );
  const quarterContCap = Math.max(
    200,
    cardInnerH - contHeaderH - memoH - bodyChromeH
  );

  const totalQuarterH =
    quarterEntries.reduce((sum, e) => sum + e.estimatedHeight, 0) +
    dayNoteQuarterH;

  // Auto-upgrade to wide horizontal card when content overflows a single quarter card
  const autoSpan: CardSpan =
    totalQuarterH > quarterPart1Cap ? 'wide' : 'quarter';

  const override: CardSizeOverride = options.sizeOverrides[day.id] || 'auto';
  const effectiveSpan: CardSpan = isBooklet(options)
    ? 'quarter'
    : override === 'auto' ? autoSpan : override;

  const entries =
    effectiveSpan === 'wide' ? buildEntries(wideColChars) : quarterEntries;
  const dayNoteH = effectiveSpan === 'wide' && footer
    ? estimateLines(footer, wideColChars - 2) * 14 + 16
    : dayNoteQuarterH;

  if (entries.length === 0) {
    const singleCard: DayCardData = {
      kind: 'day',
      cardKey: day.id,
      day,
      span: effectiveSpan,
      autoSpan,
      partIndex: 0,
      totalParts: 1,
      stayHotel,
      visitMinutes,
      transitMinutes,
      leftStops: [],
      rightStops: [],
      footer,
      showDayNote: Boolean(footer),
    };
    return {
      cards: [singleCard],
      meta: {
        cardKey: day.id,
        label: `Day ${day.dayNumber}`,
        color: day.color,
        autoSpan,
        effectiveSpan,
        override,
        partCount: 1,
      },
    };
  }

  const rawParts: {
    leftStops: DayCardStopEntry[];
    rightStops: DayCardStopEntry[];
    showDayNote: boolean;
  }[] = [];

  if (effectiveSpan === 'quarter') {
    let cursor = 0;
    let partIdx = 0;

    while (cursor < entries.length) {
      const cap = partIdx === 0 ? quarterPart1Cap : quarterContCap;
      const chunk: DayCardStopEntry[] = [];
      // Reserve 18px if continuation card displays incoming segment banner
      let used = partIdx > 0 && entries[cursor].incomingSegment ? 18 : 0;

      while (cursor < entries.length) {
        const entry = entries[cursor];
        const isLastOverall = cursor === entries.length - 1;
        const needed = entry.estimatedHeight + (isLastOverall ? dayNoteH : 0);

        if (chunk.length > 0 && used + needed > cap) {
          break;
        }
        chunk.push(entry);
        used += entry.estimatedHeight;
        cursor += 1;
      }

      rawParts.push({
        leftStops: chunk,
        rightStops: [],
        showDayNote: false,
      });
      partIdx += 1;
    }

    // Check if dayNote fits on the last part; if still tiny or fits, keep on last part
    if (rawParts.length > 0 && footer) {
      rawParts[rawParts.length - 1].showDayNote = true;
    }
  } else {
    // Wide horizontal card: 2 columns side-by-side
    let cursor = 0;
    let partIdx = 0;

    while (cursor < entries.length) {
      const colCap = partIdx === 0 ? quarterPart1Cap : quarterContCap;
      const left: DayCardStopEntry[] = [];
      const right: DayCardStopEntry[] = [];

      // Fill left column first
      let leftUsed = partIdx > 0 && entries[cursor].incomingSegment ? 18 : 0;
      while (cursor < entries.length) {
        const entry = entries[cursor];
        if (left.length > 0 && leftUsed + entry.estimatedHeight > colCap) {
          break;
        }
        left.push(entry);
        leftUsed += entry.estimatedHeight;
        cursor += 1;
      }

      // Fill right column next
      let rightUsed =
        cursor < entries.length && entries[cursor].incomingSegment ? 18 : 0;
      while (cursor < entries.length) {
        const entry = entries[cursor];
        const isLastOverall = cursor === entries.length - 1;
        const needed = entry.estimatedHeight + (isLastOverall ? dayNoteH : 0);
        if (right.length > 0 && rightUsed + needed > colCap) {
          break;
        }
        right.push(entry);
        rightUsed += entry.estimatedHeight;
        cursor += 1;
      }

      // If everything for this part fit inside left+right (especially on single wide card),
      // rebalance left & right columns visually so left isn't tall while right is empty
      const combined = [...left, ...right];
      const isLastPart = cursor >= entries.length;
      const balanced = splitStopsIntoBalancedColumns(
        combined,
        colCap,
        isLastPart ? dayNoteH : 0
      );

      rawParts.push({
        leftStops: balanced.left,
        rightStops: balanced.right,
        showDayNote: isLastPart && Boolean(footer),
      });
      partIdx += 1;
    }
  }

  const totalParts = rawParts.length;
  const cards: DayCardData[] = rawParts.map((part, idx) => ({
    kind: 'day',
    cardKey: day.id,
    day,
    span: effectiveSpan,
    autoSpan,
    partIndex: idx,
    totalParts,
    stayHotel,
    visitMinutes,
    transitMinutes,
    leftStops: part.leftStops,
    rightStops: part.rightStops,
    footer,
    showDayNote: part.showDayNote,
  }));

  return {
    cards,
    meta: {
      cardKey: day.id,
      label: `Day ${day.dayNumber}`,
      color: day.color,
      autoSpan,
      effectiveSpan,
      override,
      partCount: totalParts,
    },
  };
}

function buildOverviewCards(
  trip: TripPlan,
  bookingAlerts: PlaceItem[],
  options: ExportLayoutOptions
): { cards: OverviewCardData[]; meta: CardControlMeta } {
  const cardInnerH = getCardInnerHeight(options);
  const memoH = options.showMemoBox ? 42 : 0;
  const headerH = 76;
  const flightsCount =
    (trip.outboundFlight ? 1 : 0) + (trip.returnFlight ? 1 : 0);
  const flightsH = flightsCount > 0 ? 28 + flightsCount * 48 : 0;
  const indexSize = 12;
  const firstDays = trip.days.slice(0, indexSize);
  const dayIndexH = firstDays.length > 0 ? 24 + firstDays.length * 16 : 0;
  const alertHeights = bookingAlerts.map(
    (p) => estimateLines(`${p.name}：${p.bookingNote || '需提前预约'}`, 24) * 14 + 14
  );
  const totalAlertsH =
    bookingAlerts.length > 0
      ? 22 + alertHeights.reduce((a, b) => a + b, 0)
      : 0;

  const quarterAvail = Math.max(160, cardInnerH - headerH - memoH - 28);
  const quarterTotal = flightsH + dayIndexH + totalAlertsH;

  const autoSpan: CardSpan = quarterTotal > quarterAvail ? 'wide' : 'quarter';
  const override: CardSizeOverride = options.sizeOverrides.overview || 'auto';
  const effectiveSpan: CardSpan = isBooklet(options)
    ? 'quarter'
    : override === 'auto' ? autoSpan : override;

  // Determine how many alerts fit on part 0
  const alertsCapPart0 =
    effectiveSpan === 'wide'
      ? Math.max(180, cardInnerH - headerH - memoH - 36)
      : Math.max(60, quarterAvail - flightsH - dayIndexH - 22);

  const part0Alerts: PlaceItem[] = [];
  let used = 0;
  let idx = 0;
  while (idx < bookingAlerts.length) {
    const h = alertHeights[idx];
    if (part0Alerts.length > 0 && used + h > alertsCapPart0) break;
    // On quarter card with very little space left, still avoid empty alert header unless at least 1 fits
    if (part0Alerts.length === 0 && used + h > alertsCapPart0 + 20 && flightsH + dayIndexH > 120) {
      break;
    }
    part0Alerts.push(bookingAlerts[idx]);
    used += h;
    idx += 1;
  }

  const cards: OverviewCardData[] = [
    {
      kind: 'overview',
      cardKey: 'overview',
      span: effectiveSpan,
      autoSpan,
      partIndex: 0,
      totalParts: 1,
      showHeaderMeta: true,
      indexDays: firstDays,
      bookingAlerts: part0Alerts,
    },
  ];

  for (let start = indexSize; start < trip.days.length; start += indexSize) {
    cards.push({
      ...cards[0],
      partIndex: cards.length,
      showHeaderMeta: false,
      indexDays: trip.days.slice(start, start + indexSize),
      bookingAlerts: [],
    });
  }

  // Continuation overview cards if there are remaining booking alerts
  const contColCap = Math.max(200, cardInnerH - 40 - memoH - 30);
  while (idx < bookingAlerts.length) {
    const leftChunk: PlaceItem[] = [];
    const rightChunk: PlaceItem[] = [];
    let uL = 0;
    while (idx < bookingAlerts.length) {
      const h = alertHeights[idx];
      if (leftChunk.length > 0 && uL + h > contColCap) break;
      leftChunk.push(bookingAlerts[idx]);
      uL += h;
      idx += 1;
    }

    if (effectiveSpan === 'wide') {
      let uR = 0;
      while (idx < bookingAlerts.length) {
        const h = alertHeights[idx];
        if (rightChunk.length > 0 && uR + h > contColCap) break;
        rightChunk.push(bookingAlerts[idx]);
        uR += h;
        idx += 1;
      }
    }

    cards.push({
      kind: 'overview',
      cardKey: 'overview',
      span: effectiveSpan,
      autoSpan,
      partIndex: cards.length,
      totalParts: 1,
      showHeaderMeta: false,
      indexDays: [],
      bookingAlerts: leftChunk,
      rightAlerts: rightChunk.length > 0 ? rightChunk : undefined,
    });
  }

  const totalParts = cards.length;
  cards.forEach((c) => {
    c.totalParts = totalParts;
  });

  return {
    cards,
    meta: {
      cardKey: 'overview',
      label: '总览卡',
      color: '#0f172a',
      autoSpan,
      effectiveSpan,
      override,
      partCount: totalParts,
    },
  };
}

// Keep the first opening on two separate A5 strips, even for a one-day trip.
// Fill unused panels immediately before the back cover.
export function bookletLayers(bodyPages: number): number {
  return Math.max(2, Math.ceil((bodyPages + 2) / 4));
}

function imposeBooklet(count: number, layout: 'single' | 'duplex'): A4SheetPage[] {
  const layers = bookletLayers(count);
  const panels: BookletPanel[] = ['front'];
  for (let n = 1; n <= count; n++) panels.push(n);
  while (panels.length < layers * 4 - 1) panels.push('blank');
  panels.push('back');

  // The outer face opens flat as [back | front]. Its reverse has page 1
  // on the left, opposite page 2 on the right of the next folded strip.
  function spread(index: number, side: BookletSpread['side']): BookletSpread {
    const first = index * 2;
    const last = panels.length - 1 - first;
    return {
      kind: 'spread', layer: index + 1, side,
      left: panels[side === '正' ? last : first + 1],
      right: panels[side === '正' ? first : last - 1],
    };
  }

  const pages: A4SheetPage[] = [];
  if (layout === 'single') {
    for (let i = 0; i < layers; i++) {
      pages.push({ pageNumber: i + 1, totalPages: layers, rows: [spread(i, '正'), spread(i, '反')] });
    }
  } else {
    // Long-edge flip keeps top/bottom aligned. After cutting the stack,
    // all top halves come first, followed by the stack of bottom halves.
    const sheets = Math.ceil(layers / 2);
    for (let i = 0; i < sheets; i++) {
      for (const side of ['正', '反'] as const) {
        const bottom = i + sheets < layers ? spread(i + sheets, side) : null;
        pages.push({ pageNumber: pages.length + 1, totalPages: sheets * 2, rows: [spread(i, side), bottom] });
      }
    }
  }
  return pages;
}

const BLANK_JOURNAL_PANEL: JournalPanel = { kind: 'blank' };

function imposeJournal(
  count: number,
  layout: 'journal-single' | 'journal-duplex',
  paperSize: JournalPaperSize
): A4SheetPage[] {
  const orientation = paperSize === 'a5' ? 'landscape' : 'portrait';
  const pages: A4SheetPage[] = [];

  if (layout === 'journal-single') {
    const panels: JournalPanel[] = [{ kind: 'front', spine: 'left' }];
    for (let n = 1; n <= count; n++) {
      panels.push({ kind: 'body', pageNumber: n, spine: 'left' });
    }
    panels.push({ kind: 'back', spine: 'right' });

    const perSheet = paperSize === 'a5' ? 2 : 4;
    const totalPages = Math.ceil(panels.length / perSheet);
    for (let i = 0; i < panels.length; i += perSheet) {
      const topRow: JournalRow = {
        kind: 'journal',
        side: '正',
        left: panels[i],
        right: panels[i + 1] ?? BLANK_JOURNAL_PANEL,
      };
      const bottomRow: JournalRow | null =
        perSheet === 4 && panels[i + 2]
          ? {
              kind: 'journal',
              side: '正',
              left: panels[i + 2],
              right: panels[i + 3] ?? BLANK_JOURNAL_PANEL,
            }
          : null;
      pages.push({
        pageNumber: pages.length + 1,
        totalPages,
        orientation,
        rows: [topRow, bottomRow],
      });
    }
    return pages;
  }

  const leaves: { recto: JournalPanel; verso: JournalPanel }[] =
    count === 0
      ? [{ recto: { kind: 'front', spine: 'left' }, verso: { kind: 'back', spine: 'right' } }]
      : [
          { recto: { kind: 'front', spine: 'left' }, verso: { kind: 'leftNote', forPage: 1, spine: 'right' } },
          ...Array.from({ length: count - 1 }, (_, i) => ({
            recto: { kind: 'body' as const, pageNumber: i + 1, spine: 'left' as const },
            verso: { kind: 'leftNote' as const, forPage: i + 2, spine: 'right' as const },
          })),
          { recto: { kind: 'body', pageNumber: count, spine: 'left' }, verso: { kind: 'back', spine: 'right' } },
        ];

  const perSheet = paperSize === 'a5' ? 2 : 4;
  const sheets = Math.ceil(leaves.length / perSheet);
  const totalPages = sheets * 2;

  for (let s = 0; s < sheets; s++) {
    const base = s * perSheet;
    const l0 = leaves[base];
    const l1 = leaves[base + 1];

    if (paperSize === 'a5') {
      // A4 landscape short-edge flip mirrors left and right panels.
      pages.push({
        pageNumber: pages.length + 1,
        totalPages,
        orientation,
        rows: [{ kind: 'journal', side: '正', left: l0.recto, right: l1?.recto ?? BLANK_JOURNAL_PANEL }, null],
      });
      pages.push({
        pageNumber: pages.length + 1,
        totalPages,
        orientation,
        rows: [{ kind: 'journal', side: '反', left: l1?.verso ?? BLANK_JOURNAL_PANEL, right: l0.verso }, null],
      });
    } else {
      // A4 portrait long-edge flip mirrors left and right within each row.
      const l2 = leaves[base + 2];
      const l3 = leaves[base + 3];
      pages.push({
        pageNumber: pages.length + 1,
        totalPages,
        orientation,
        rows: [
          { kind: 'journal', side: '正', left: l0.recto, right: l1?.recto ?? BLANK_JOURNAL_PANEL },
          l2 ? { kind: 'journal', side: '正', left: l2.recto, right: l3?.recto ?? BLANK_JOURNAL_PANEL } : null,
        ],
      });
      pages.push({
        pageNumber: pages.length + 1,
        totalPages,
        orientation,
        rows: [
          { kind: 'journal', side: '反', left: l1?.verso ?? BLANK_JOURNAL_PANEL, right: l0.verso },
          l2 ? { kind: 'journal', side: '反', left: l3?.verso ?? BLANK_JOURNAL_PANEL, right: l2.verso } : null,
        ],
      });
    }
  }

  return pages;
}

// Filter before measuring, counting or paginating. Only original edges survive,
// even if the segment cache still has a route between now-adjacent stops.
function printableTrip(source: TripPlan, places: Record<string, PlaceItem>, options: ExportLayoutOptions): TripPlan {
  const full = options.detailMode === 'full';
  const included = (id: string) => places[id] && (!options.categories || options.categories.includes(places[id].category));
  const days = source.days.map(day => {
    const segments: TripDay['segments'] = {};
    if (options.detailMode !== 'compact') {
      for (let i = 1; i < day.stops.length; i++) {
        const from = day.stops[i - 1];
        const to = day.stops[i];
        const key = `${from.id}__${to.id}`;
        if (included(from.placeId) && included(to.placeId) && day.segments[key]) {
          segments[key] = day.segments[key];
        }
      }
    }
    return {
      ...day,
      stops: day.stops.filter(stop => included(stop.placeId)),
      segments,
      alternativeIds: full ? day.alternativeIds?.filter(included) : [],
      stayHotelId: day.stayHotelId && included(day.stayHotelId) ? day.stayHotelId : null,
      luggageNote: full && (!options.categories || options.categories.includes('hotel')) ? day.luggageNote : '',
      dayNote: full ? day.dayNote : '',
    };
  });
  return { ...source, days, places: source.places.filter(p => included(p.id)) };
}

export function buildA4PrintablePages(
  source: TripPlan,
  placeById: Record<string, PlaceItem>,
  alerts: PlaceItem[],
  options: ExportLayoutOptions
): BuiltA4Plan {
  const trip = printableTrip(source, placeById, options);
  const bookingAlerts = options.detailMode === 'full'
    ? alerts.filter(p => !options.categories || options.categories.includes(p.category))
    : [];
  const allCards: PrintableCard[] = [];
  const controls: CardControlMeta[] = [];

  const overview = buildOverviewCards(trip, bookingAlerts, options);
  allCards.push(...overview.cards);
  controls.push(overview.meta);

  if (options.pagination === 'continuous') {
    allCards.push(...buildContinuousDays(trip.days, placeById, options));
  } else {
    for (const day of trip.days) {
      const built = buildDayCards(day, placeById, options);
      allCards.push(...built.cards);
      controls.push(built.meta);
    }
  }

  if (options.layout === 'single' || options.layout === 'duplex') {
    return { trip, cards: allCards, pages: imposeBooklet(allCards.length, options.layout), controls: [] };
  }

  if (isJournalLayout(options.layout)) {
    return {
      trip,
      cards: allCards,
      pages: imposeJournal(allCards.length, options.layout, options.paperSize ?? 'a6'),
      controls: [],
    };
  }

  // Pack cards in strict chronological order into A4 rows (each row = 2 quarter slots or 1 wide slot)
  const rows: A4PageRow[] = [];
  for (const card of allCards) {
    if (card.span === 'wide') {
      rows.push({ kind: 'wide', card });
    } else {
      const last = rows[rows.length - 1];
      if (last && last.kind === 'pair' && last.right === null) {
        last.right = card;
      } else {
        rows.push({ kind: 'pair', left: card, right: null });
      }
    }
  }

  // Group rows into A4 pages (2 rows per page)
  const pages: A4SheetPage[] = [];
  const totalPages = Math.max(1, Math.ceil(rows.length / 2));
  for (let i = 0; i < rows.length; i += 2) {
    pages.push({
      pageNumber: Math.floor(i / 2) + 1,
      totalPages,
      rows: [rows[i], rows[i + 1] ?? null],
    });
  }

  return { trip, cards: allCards, pages, controls };
}
