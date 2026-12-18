import {
  getStopMinutes,
  type DayStop,
  type PlaceItem,
  type RouteSegment,
  type TripDay,
  type TripPlan,
} from '../types/trip.ts';
import { alternativeNames } from './alternatives.ts';

export type CardSpan = 'quarter' | 'wide';
export type CardSizeOverride = 'auto' | CardSpan;
export type ExportDetailMode = 'full' | 'compact';
export type PrintColorTheme = 'eco' | 'vivid';

/** Standard A4 Portrait @ 96 CSS DPI (210mm x 297mm) */
export const A4_WIDTH_PX = 794;
export const A4_HEIGHT_PX = 1123;
export const A4_HALF_W = 397;
export const A4_TOP_H = 561;
export const A4_BOT_H = 562;

export interface ExportLayoutOptions {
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

export type PrintableCard = OverviewCardData | DayCardData;

export type A4PageRow =
  | { kind: 'pair'; left: PrintableCard; right: PrintableCard | null }
  | { kind: 'wide'; card: PrintableCard };

export interface A4SheetPage {
  pageNumber: number;
  totalPages: number;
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
  if (!text || !text.trim()) return 0;
  const paragraphs = text.split(/\r?\n/);
  let lines = 0;
  for (const p of paragraphs) {
    lines += Math.max(1, Math.ceil(weightedLength(p.trim()) / charsPerLine));
  }
  return lines;
}

function getCardInnerHeight(showCutLines: boolean): number {
  const pad = showCutLines ? 20 : 12;
  return A4_TOP_H - pad * 2;
}

function estimateStopBlockHeight(
  stop: DayStop,
  place: PlaceItem,
  outgoingSegment: RouteSegment | null,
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
  let h = titleLines * 15 + 5;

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
  } else {
    // Compact mode: if booking required, show a short inline/sub-line cue
    if (place.bookingRequired && place.bookingNote?.trim()) {
      h += 13;
    }
  }

  if (outgoingSegment) {
    let segH = 19;
    if (options.detailMode === 'full' && outgoingSegment.transportNote?.trim()) {
      const segText = `打车 12.5km · 约30m (${outgoingSegment.transportNote})`;
      const segLines = estimateLines(segText, charsPerLine - 3);
      if (segLines > 1) {
        segH += (segLines - 1) * 13;
      }
    }
    h += segH;
  } else {
    h += 4;
  }

  return h;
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

function buildDayCards(
  day: TripDay,
  placeById: Record<string, PlaceItem>,
  options: ExportLayoutOptions
): { cards: DayCardData[]; meta: CardControlMeta } {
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

  const cardInnerH = getCardInnerHeight(options.showCutLines);
  const memoH = options.showMemoBox ? 42 : 0;
  const part1HeaderH = 44;
  const contHeaderH = 36;
  const hotelBarLines =
    (stayHotel ? 1 : 0) + (day.luggageNote?.trim() ? 1 : 0);
  const hotelBarH = hotelBarLines > 0 ? hotelBarLines * 17 + 12 : 0;
  const bodyChromeH = 18 + 18; // vertical padding + conservative safety buffer

  const quarterPart1Cap = Math.max(
    180,
    cardInnerH - part1HeaderH - hotelBarH - memoH - bodyChromeH
  );
  const quarterContCap = Math.max(
    200,
    cardInnerH - contHeaderH - memoH - bodyChromeH
  );

  // Measure stops at quarter width first to decide autoSpan
  const quarterChars = 24;
  const wideColChars = 27;

  const buildEntries = (charsPerLine: number): DayCardStopEntry[] => {
    const validStops = day.stops
      .map((stop, rawIdx) => ({ stop, place: placeById[stop.placeId], rawIdx }))
      .filter((x): x is { stop: DayStop; place: PlaceItem; rawIdx: number } =>
        Boolean(x.place)
      );

    return validStops.map((item, idx) => {
      const prev = validStops[idx - 1];
      const next = validStops[idx + 1];
      const incomingSegment = prev
        ? day.segments[`${prev.stop.id}__${item.stop.id}`] ?? null
        : null;
      const outgoingSegment = next
        ? day.segments[`${item.stop.id}__${next.stop.id}`] ?? null
        : null;

      return {
        stop: item.stop,
        place: item.place,
        orderNumber: idx + 1,
        incomingSegment,
        outgoingSegment,
        estimatedHeight: estimateStopBlockHeight(
          item.stop,
          item.place,
          outgoingSegment,
          options,
          charsPerLine
        ),
      };
    });
  };

  const quarterEntries = buildEntries(quarterChars);
  const names = alternativeNames(day, placeById);
  const footer = [
    day.dayNote?.trim() && '📌 今日备忘 · ' + day.dayNote.trim(),
    names && '当天备选 · ' + names,
  ].filter(Boolean).join('\n');
  const dayNoteQuarterH = footer
    ? estimateLines(footer, quarterChars - 2) * 14 + 16
    : 0;
  const totalQuarterH =
    quarterEntries.reduce((sum, e) => sum + e.estimatedHeight, 0) +
    dayNoteQuarterH;

  // Auto-upgrade to wide horizontal card when content overflows a single quarter card
  const autoSpan: CardSpan =
    totalQuarterH > quarterPart1Cap ? 'wide' : 'quarter';

  const override: CardSizeOverride = options.sizeOverrides[day.id] || 'auto';
  const effectiveSpan: CardSpan = override === 'auto' ? autoSpan : override;

  const entries =
    effectiveSpan === 'wide' ? buildEntries(wideColChars) : quarterEntries;
  const dayNoteH = footer
    ? estimateLines(
        footer,
        (effectiveSpan === 'wide' ? wideColChars : quarterChars) - 2
      ) *
        14 +
      16
    : 0;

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
  const cardInnerH = getCardInnerHeight(options.showCutLines);
  const memoH = options.showMemoBox ? 42 : 0;
  const headerH = 62;
  const flightsCount =
    (trip.outboundFlight ? 1 : 0) + (trip.returnFlight ? 1 : 0);
  const flightsH = flightsCount > 0 ? 22 + flightsCount * 42 : 0;
  const dayIndexH = trip.days.length > 0 ? 20 + Math.min(trip.days.length, 6) * 16 : 0;
  const alertHeights = bookingAlerts.map(
    (p) => estimateLines(`${p.name}：${p.bookingNote || '需提前预约'}`, 24) * 14 + 6
  );
  const totalAlertsH =
    bookingAlerts.length > 0
      ? 22 + alertHeights.reduce((a, b) => a + b, 0)
      : 0;

  const quarterAvail = Math.max(160, cardInnerH - headerH - memoH - 28);
  const quarterTotal = flightsH + dayIndexH + totalAlertsH;

  const autoSpan: CardSpan = quarterTotal > quarterAvail ? 'wide' : 'quarter';
  const override: CardSizeOverride = options.sizeOverrides.overview || 'auto';
  const effectiveSpan: CardSpan = override === 'auto' ? autoSpan : override;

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
      bookingAlerts: part0Alerts,
    },
  ];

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

export function buildA4PrintablePages(
  trip: TripPlan,
  placeById: Record<string, PlaceItem>,
  bookingAlerts: PlaceItem[],
  options: ExportLayoutOptions
): BuiltA4Plan {
  const allCards: PrintableCard[] = [];
  const controls: CardControlMeta[] = [];

  const overview = buildOverviewCards(trip, bookingAlerts, options);
  allCards.push(...overview.cards);
  controls.push(overview.meta);

  for (const day of trip.days) {
    const built = buildDayCards(day, placeById, options);
    allCards.push(...built.cards);
    controls.push(built.meta);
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

  return { pages, controls };
}
