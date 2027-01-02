'use client';

import { Button, Checkbox, Spinner, ToggleButton, toast } from '@heroui/react';
import { Segments } from '@/components/ui/ChoiceGroup';
import { Modal } from '@/components/ui/Modal';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toPng } from 'html-to-image';
import { alternativeNames, bookingPlaces } from '../utils/alternatives';
import {
  AlertCircle,
  BedDouble,
  CalendarDays,
  Check,
  Clock,
  Columns2,
  Copy,
  Download,
  FileText,
  Globe,
  Image as ImageIcon,
  LayoutGrid,
  Luggage,
  Plane,
  PlaneTakeoff,
  Printer,
  RotateCcw,
  Scissors,
  Smartphone,
  StickyNote,
  TrainFront,
  Upload,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { CategoryIcon, TransportIcon } from '@/components/icons/TripIcons';
import { CityCover } from '@/components/ui/CityCover';
import {
  getStopMinutes,
  getTransportEmoji,
  isTrainTransport,
  type FlightInfo,
  type PlaceCategory,
  type PlaceItem,
  type RouteSegment,
  type TripPlan,
} from '../types/trip';
import {
  assessDayWorkload,
  CATEGORY_META,
  TRANSPORT_META,
} from '../constants/ui';
import {
  formatDistance,
  formatDuration,
  formatTripCitiesLabel,
  getTripCities,
} from '../utils/geo';
import {
  A4_BOT_H,
  A4_HALF_W,
  A4_HEIGHT_PX,
  A4_LANDSCAPE_HEIGHT_PX,
  A4_LANDSCAPE_WIDTH_PX,
  A4_TOP_H,
  A4_WIDTH_PX,
  A5_PANEL_SCALE,
  BOOKLET_PADDING,
  FOLIO_HEIGHT,
  JOURNAL_OUTER_PAD,
  JOURNAL_SPINE_PAD,
  bookletLayers,
  buildA4PrintablePages,
  isJournalLayout,
  routeNote,
  type PrintLayout,
  type DayPagination,
  type A4SheetPage,
  type CardSizeOverride,
  type DayCardData,
  type DayCardStopEntry,
  type ExportDetailMode,
  type JournalLeftStyle,
  type JournalPanel,
  type JournalPaperSize,
  type OverviewCardData,
  type PrintableCard,
  type PrintColorTheme,
} from '../utils/exportLayout';
import {
  downloadTripJson,
  readTripFile,
} from '../utils/tripFiles';
import { copyTextToClipboard } from '../utils/clipboard';
import { TripSharePanel } from './TripSharePanel';

interface ExportItineraryModalProps {
  isOpen: boolean;
  trip: TripPlan;
  existingTripIds?: Set<string>;
  shareActive?: boolean;
  jevConfigured?: boolean;
  onShareActiveChange?: (tripId: string, active: boolean) => void;
  onClose: () => void;
  onImportTripJson: (imported: TripPlan[]) => Promise<void>;
}

type ExportViewMode = 'a4' | 'long' | 'share';

/** Solid canvas behind the long poster; also the PNG background so rounded corners blend. */
const POSTER_BG = '#f4f6f9';
const PRINT_CATEGORIES = Object.keys(CATEGORY_META) as PlaceCategory[];

interface RoundTripRow {
  tag: string;
  f: FlightInfo;
}

function getRoundTripRows(trip: TripPlan): RoundTripRow[] {
  const rows: RoundTripRow[] = [];
  if (trip.outboundFlight) rows.push({ tag: '去程', f: trip.outboundFlight });
  if (trip.returnFlight) rows.push({ tag: '返程', f: trip.returnFlight });
  return rows;
}

function getRoundTripHeading(rows: RoundTripRow[]): { label: string; allTrain: boolean } {
  const allTrain = rows.every((r) => isTrainTransport(r.f));
  const allFlight = rows.every((r) => !isTrainTransport(r.f));
  return {
    label: allTrain ? '往返火车' : allFlight ? '往返航班' : '往返大交通',
    allTrain,
  };
}

const BigTransportGlyph: React.FC<{ train: boolean; className: string }> = ({ train, className }) =>
  train ? <TrainFront className={className} /> : <Plane className={className} />;

function formatShortDate(dateStr?: string): string {
  if (!dateStr) return '';
  const parts = dateStr.split('-');
  if (parts.length === 3) {
    return `${parts[1]}/${parts[2]}`;
  }
  return dateStr;
}

function renderSegmentSummary(
  seg: RouteSegment,
  detailMode: ExportDetailMode,
  showCost: boolean
): string {
  const tm = TRANSPORT_META[seg.mode];
  const parts = [
    tm.short,
    formatDistance(seg.distanceMeters),
    `约${formatDuration(seg.durationMinutes)}`,
  ];
  if (showCost && seg.cost > 0) {
    parts.push(`¥${seg.cost}`);
  }
  const base = parts.join(' · ');
  const note = routeNote(seg, detailMode);
  if (note) {
    return `${base}（${note}）`;
  }
  return base;
}

interface CardRenderSharedProps {
  trip: TripPlan;
  citiesLabel: string;
  totalSummary: { total: number; perPerson: number };
  detailMode: ExportDetailMode;
  colorTheme: PrintColorTheme;
  showMemoBox: boolean;
  showCost: boolean;
}

const HandwrittenMemoStrip: React.FC<{ label: string }> = ({ label }) => (
  <div className="shrink-0 h-[40px] px-3 pt-1 pb-1.5 border-t border-dashed border-slate-300/90 bg-slate-50/40 flex flex-col justify-between">
    <div className="text-[9px] text-slate-400 leading-none tracking-wide">
      ✎ {label}
    </div>
    <div className="border-b border-dotted border-slate-300 w-full h-3" />
  </div>
);

const OverviewCardView: React.FC<
  CardRenderSharedProps & { card: OverviewCardData }
> = ({
  trip,
  citiesLabel,
  totalSummary,
  detailMode,
  colorTheme,
  showMemoBox,
  showCost,
  card,
}) => {
  const isEco = colorTheme !== 'vivid';
  const isWide = card.span === 'wide';
  const partSuffix =
    card.totalParts > 1 ? ` (${card.partIndex + 1}/${card.totalParts})` : '';

  const renderFlights = () => {
    const rows = getRoundTripRows(trip);
    if (rows.length === 0) return null;
    const heading = getRoundTripHeading(rows);

    return (
      <div className="space-y-1">
        <div className="text-[10px] font-semibold text-slate-800 flex items-center gap-1">
          <BigTransportGlyph train={heading.allTrain} className="w-3 h-3 text-slate-500 shrink-0" />
          <span>{heading.label}</span>
          <span className="text-slate-400 font-normal">
            {trip.departureCity || '出发地'} ⇄ {citiesLabel}
          </span>
        </div>
        <div className="space-y-1">
          {rows.map(({ tag, f }) => {
            const isTrain = isTrainTransport(f);
            return (
              <div
                key={tag}
                className={`rounded-lg border px-2 py-1 text-[10px] ${
                  isTrain
                    ? 'border-violet-200/80 bg-violet-50/40'
                    : 'border-sky-200/80 bg-sky-50/40'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1 min-w-0">
                    <span
                      className={`px-1.5 rounded font-semibold text-[9px] shrink-0 ${
                        isTrain ? 'bg-violet-500/10 text-violet-700' : 'bg-sky-500/10 text-sky-700'
                      }`}
                    >
                      {tag}
                    </span>
                    <BigTransportGlyph train={isTrain} className="w-3 h-3 text-slate-500 shrink-0" />
                    <span className="font-semibold text-slate-900 truncate">
                      {f.flightNo}
                    </span>
                    {detailMode === 'full' && f.airline && (
                      <span className="text-slate-500 truncate text-[9px]">
                        {f.airline}
                      </span>
                    )}
                    {isTrain && f.seatInfo && (
                      <span className="text-violet-700 truncate text-[9px]">
                        · {f.seatInfo}
                      </span>
                    )}
                  </div>
                  <div className="text-[9px] text-slate-500 shrink-0">
                    {formatShortDate(f.date)}
                    {showCost && f.cost ? ` · ¥${f.cost}` : ''}
                  </div>
                </div>
                <div className="mt-0.5 flex items-center justify-between text-[10px] text-slate-800">
                  <span className="truncate">
                    <strong className="font-semibold">
                      {f.depTime || '--:--'}
                    </strong>{' '}
                    {f.depAirport}
                    {f.depTerminal ? (isTrain ? `(${f.depTerminal})` : f.depTerminal) : ''}
                  </span>
                  <span className="px-1 shrink-0 text-slate-400">
                    →
                  </span>
                  <span className="truncate text-right">
                    <strong className="font-semibold">
                      {f.arrTime || '--:--'}
                      {f.arriveDayDiff && f.arriveDayDiff > 0 ? (
                        <sup className="text-[8px] text-violet-700 ml-0.5">
                          +{f.arriveDayDiff}
                        </sup>
                      ) : null}
                    </strong>{' '}
                    {f.arrAirport}
                    {!isTrain ? f.arrTerminal || '' : ''}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const renderDayIndex = () => (
    <div className="space-y-1">
      <div className="text-[10px] font-semibold text-slate-800 flex items-center gap-1">
        <CalendarDays className="w-3 h-3 text-slate-500 shrink-0" />
        每日速览（共 {trip.days.length} 天）
      </div>
      <div className="space-y-0.5">
        {card.indexDays.map((d) => (
          <div
            key={d.id}
            className="flex items-center gap-1.5 text-[10px] leading-snug text-slate-700"
          >
            <span
              className="tripmap-day-dot w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: d.color }}
            />
            <span className="font-semibold text-slate-900 shrink-0">
              D{d.dayNumber}
            </span>
            {d.date && (
              <span className="text-[9px] text-slate-400 shrink-0">
                {formatShortDate(d.date)}
              </span>
            )}
            <span className="truncate flex-1">{d.title || '未命名行程'}</span>
            <span className="text-[9px] text-slate-400 shrink-0">
              {d.stops.length}站
            </span>
          </div>
        ))}
      </div>
    </div>
  );

  const renderAlertList = (alerts: PlaceItem[], title?: string) => {
    if (alerts.length === 0) return null;
    return (
      <div className="space-y-1">
        {title && (
          <div className="text-[10px] font-semibold text-amber-900 flex items-center gap-1">
            <AlertCircle className="w-3 h-3 text-amber-600 shrink-0" />
            <span>{title}</span>
          </div>
        )}
        <div className="space-y-1">
          {alerts.map((p) => (
            <div
              key={p.id}
              className="text-[10px] leading-[1.35] text-slate-800 bg-amber-50/50 border border-amber-200/70 rounded-md px-2 py-1"
            >
              <span className="font-semibold text-amber-950">{p.name}：</span>
              <span className="text-slate-700">
                {p.bookingNote?.trim() || '需提前预约购票'}
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="h-full w-full rounded-xl bg-white border border-slate-300 flex flex-col overflow-hidden">
      {card.showHeaderMeta ? (
        <div
          className={`px-3 py-2 shrink-0 ${
            isEco
              ? 'bg-slate-50 border-b border-slate-200 border-l-4 border-l-slate-800 text-slate-900'
              : 'bg-slate-900 text-white'
          }`}
        >
          <div
            className={`flex items-center justify-between text-[9px] font-semibold tracking-wide ${
              isEco ? 'text-slate-500' : 'text-slate-300'
            }`}
          >
            <span>TripMap · 行程总览{partSuffix}</span>
            <span>
              {citiesLabel} · {trip.days.length}天
            </span>
          </div>
          <div className="text-[13px] font-semibold leading-tight truncate mt-0.5">
            {trip.name}
          </div>
          <div
            className={`flex flex-wrap items-center gap-x-2.5 gap-y-0.5 mt-1 text-[9.5px] ${
              isEco ? 'text-slate-600' : 'text-slate-200'
            }`}
          >
            {trip.departureCity && (
              <span className="inline-flex items-center gap-0.5">
                <PlaneTakeoff className="w-2.5 h-2.5 shrink-0" />
                {trip.departureCity}出发
              </span>
            )}
            {trip.startDate && (
              <span className="inline-flex items-center gap-0.5">
                <CalendarDays className="w-2.5 h-2.5 shrink-0" />
                {trip.startDate}
              </span>
            )}
            <span className="inline-flex items-center gap-0.5">
              <Users className="w-2.5 h-2.5 shrink-0" />
              {trip.travelersCount}人
            </span>
            {showCost && (
              <span className="inline-flex items-center gap-0.5">
                <Wallet className="w-2.5 h-2.5 shrink-0" />
                人均¥{totalSummary.perPerson}（共¥{totalSummary.total}）
              </span>
            )}
          </div>
        </div>
      ) : (
        <div
          className={`px-3 py-1.5 shrink-0 flex items-center justify-between ${
            isEco
              ? 'bg-amber-50/70 border-b border-amber-200 border-l-4 border-l-amber-500 text-amber-950'
              : 'bg-slate-800 text-white'
          }`}
        >
          <span className="text-[11px] font-semibold">
            行程总览 · {card.indexDays.length ? '每日速览' : '行前预约清单'}（续{partSuffix}）
          </span>
          <span className="text-[9px] opacity-80 truncate max-w-[140px]">
            {trip.name}
          </span>
        </div>
      )}

      <div className="flex-1 min-h-0 px-3 py-2 overflow-hidden">
        {card.showHeaderMeta ? (
          isWide ? (
            <div className="grid grid-cols-2 gap-3.5 h-full">
              <div className="space-y-2.5 overflow-hidden">
                {renderFlights()}
                {renderDayIndex()}
              </div>
              <div className="border-l border-dashed border-slate-200 pl-3 space-y-2 overflow-hidden">
                {card.bookingAlerts.length > 0 ? (
                  renderAlertList(card.bookingAlerts, '行前必看 · 预约抢票提醒')
                ) : (
                  <div className="text-[10px] text-slate-400 italic pt-1">
                    暂无标记需提前预约的景点或餐厅。可在地图标点详情里勾选「需提前预约」以自动汇总到这里。
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-2 overflow-hidden">
              {renderFlights()}
              {renderDayIndex()}
              {renderAlertList(card.bookingAlerts, '行前预约提醒')}
            </div>
          )
        ) : card.indexDays.length ? renderDayIndex() : isWide ? (
          <div className="grid grid-cols-2 gap-3.5 h-full">
            <div className="overflow-hidden">
              {renderAlertList(card.bookingAlerts)}
            </div>
            <div className="border-l border-dashed border-slate-200 pl-3 overflow-hidden">
              {renderAlertList(card.rightAlerts || [])}
            </div>
          </div>
        ) : (
          <div className="overflow-hidden">
            {renderAlertList(card.bookingAlerts)}
          </div>
        )}
      </div>

      {showMemoBox && (
        <HandwrittenMemoStrip label="行前备忘 / 酒店订单号 / 紧急联系" />
      )}
    </div>
  );
};

const DayStopColumnView: React.FC<{
  entries: DayCardStopEntry[];
  dayColor: string;
  colorTheme: PrintColorTheme;
  detailMode: ExportDetailMode;
  showCost: boolean;
  incomingLabel?: string | null;
  dayNote?: string | null;
}> = ({
  entries,
  dayColor,
  colorTheme,
  detailMode,
  showCost,
  incomingLabel,
  dayNote,
}) => {
  const isEco = colorTheme !== 'vivid';
  const firstIncoming = entries[0]?.incomingSegment;

  return (
    <div className="space-y-1">
      {incomingLabel && firstIncoming && (
        <div
          className="text-[9.5px] text-slate-500 pb-0.5 mb-0.5 border-b border-dashed flex items-center gap-1 leading-tight"
          style={{ borderColor: `${dayColor}66` }}
        >
          <span className="font-semibold shrink-0" style={{ color: dayColor }}>
            ↳ {incomingLabel}：
          </span>
          <TransportIcon mode={firstIncoming.mode} className="w-2.5 h-2.5 text-slate-400 shrink-0" />
          <span className="min-w-0 break-words">
            {renderSegmentSummary(firstIncoming, detailMode, showCost)}
          </span>
        </div>
      )}

      {entries.map((entry, idx) => {
        const { stop, place, orderNumber, outgoingSegment } = entry;
        const durMins = getStopMinutes(stop, place);
        const hasNextInSameCol = idx < entries.length - 1;

        return (
          <React.Fragment key={stop.id}>
            <div data-stop-order={orderNumber} className="flex items-start gap-1.5">
              <span
                className="w-[17px] h-[17px] rounded-full text-[9.5px] font-semibold flex items-center justify-center shrink-0 mt-[1px]"
                style={
                  isEco
                    ? {
                        backgroundColor: `${dayColor}16`,
                        color: dayColor,
                        border: `1.2px solid ${dayColor}`,
                      }
                    : {
                        backgroundColor: dayColor,
                        color: '#ffffff',
                      }
                }
              >
                {orderNumber}
              </span>

              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-baseline gap-x-1 gap-y-0.5 leading-[1.3]">
                  {stop.timeSlot && (
                    <span className="text-[10.5px] tabular-nums font-semibold px-1 py-0 rounded bg-slate-100 text-slate-700 border border-slate-200/80">
                      {stop.timeSlot}
                    </span>
                  )}
                  <span className={`font-semibold text-slate-900 break-words ${detailMode === 'full' ? 'text-[11px]' : 'text-[12px]'}`}>
                    <CategoryIcon
                      category={place.category}
                      className="inline w-2.5 h-2.5 mr-0.5 align-[-1px] text-slate-500"
                    />
                    {place.name}
                  </span>
                  {durMins > 0 && (
                    <span className="text-[9.5px] text-slate-500">
                      · {formatDuration(durMins)}
                    </span>
                  )}
                  {showCost && place.cost > 0 && place.category !== 'hotel' && (
                    <span className="text-[9.5px] text-emerald-700 font-semibold">
                      · ¥{place.cost}
                    </span>
                  )}
                </div>

                {detailMode === 'full' && (
                  <>
                    {place.openingHours?.trim() && (
                      <div className="text-[9.5px] text-slate-500 leading-[1.3] mt-0.5">
                        <Clock className="inline w-2.5 h-2.5 mr-0.5 align-[-1px] text-slate-400" />
                        {place.openingHours.trim()}
                      </div>
                    )}
                    {stop.stopMemo?.trim() && (
                      <div className="text-[9.5px] text-slate-700 bg-slate-50 border border-slate-200/70 rounded px-1.5 py-0.5 mt-0.5 leading-[1.3] break-words">
                        {stop.stopMemo.trim()}
                      </div>
                    )}
                    {place.notes?.trim() && (
                      <div className="text-[9.5px] text-slate-500 mt-0.5 leading-[1.3] break-words">
                        {place.notes.trim()}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            {hasNextInSameCol && outgoingSegment && (
              <div className="pl-[8px] py-[1px]">
                <div
                  className="border-l-[1.5px] border-dashed pl-2.5 py-[1px] text-[9.5px] text-slate-500 leading-[1.25] break-words"
                  style={{ borderColor: `${dayColor}99` }}
                >
                  <TransportIcon
                    mode={outgoingSegment.mode}
                    className="inline w-2.5 h-2.5 mr-0.5 align-[-1px] text-slate-400"
                  />
                  {renderSegmentSummary(outgoingSegment, detailMode, showCost)}
                </div>
              </div>
            )}
          </React.Fragment>
        );
      })}

      {dayNote?.trim() && (
        <div className="mt-1.5 pt-1 border-t border-slate-200/80 text-[9.5px] text-slate-700 leading-[1.3] break-words">
          <span className="whitespace-pre-line">{dayNote}</span>
        </div>
      )}
    </div>
  );
};

const DayCardView: React.FC<
  CardRenderSharedProps & { card: DayCardData; continuous?: boolean }
> = ({ detailMode, colorTheme, showMemoBox, showCost, card, continuous }) => {
  const { day, stayHotel, visitMinutes, transitMinutes } = card;
  const isEco = colorTheme !== 'vivid';
  const isWide = card.span === 'wide';
  const isFirstPart = card.partIndex === 0;
  const partLabel =
    card.totalParts > 1 ? ` (${card.partIndex + 1}/${card.totalParts})` : '';
  const wl = assessDayWorkload(visitMinutes, transitMinutes, day.stops.length);

  return (
    <div
      data-flow-day={continuous ? day.id : undefined}
      className={`w-full rounded-xl bg-white border flex flex-col overflow-hidden ${continuous ? 'shrink-0' : 'h-full'}`}
      style={{
        borderColor: isEco ? `${day.color}55` : '#cbd5e1',
      }}
    >
      <div
        className={`px-3 shrink-0 flex items-center justify-between gap-2 ${
          isFirstPart ? 'py-1.5' : 'py-1'
        }`}
        style={
          isEco
            ? {
                backgroundColor: `${day.color}12`,
                borderBottom: `1px solid ${day.color}38`,
                borderLeft: `4px solid ${day.color}`,
                color: '#0f172a',
              }
            : {
                backgroundColor: day.color,
                color: '#ffffff',
              }
        }
      >
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[9.5px] font-semibold leading-tight">
            <span
              style={isEco ? { color: day.color } : undefined}
              className="shrink-0"
            >
              DAY {day.dayNumber}
              {partLabel}
            </span>
            {day.date && (
              <span className={isEco ? 'text-slate-500 font-semibold' : 'opacity-90 font-semibold'}>
                · {day.date}
              </span>
            )}
          </div>
          <div className="text-[12px] font-semibold leading-snug truncate">
            {day.title || `第 ${day.dayNumber} 天`}
          </div>
        </div>

        {isFirstPart && detailMode === 'full' && (
          <div
            className={`text-right shrink-0 px-2 py-0.5 rounded-lg text-[9px] leading-tight ${
              isEco
                ? 'bg-white/90 border border-slate-200/90 text-slate-700'
                : 'bg-black/20 text-white'
            }`}
          >
            <div className="font-semibold">{wl.badge}</div>
            <div className={isEco ? 'text-slate-500' : 'opacity-90'}>
              玩{formatDuration(visitMinutes)} · 路{formatDuration(transitMinutes)}
            </div>
          </div>
        )}
      </div>

      {/* Stay Hotel & Luggage strip (part 1 only) */}
      {isFirstPart && (stayHotel || day.luggageNote?.trim()) && (
        <div className="px-3 py-1 bg-slate-50/80 border-b border-slate-200/70 text-[9.5px] space-y-0.5 shrink-0">
          {stayHotel && (
            <div className="flex items-center gap-1 text-slate-800 truncate">
              <BedDouble className="w-3 h-3 text-slate-500 shrink-0" />
              <span className="font-semibold shrink-0">当晚住：</span>
              <span className="truncate font-medium">{stayHotel.name}</span>
              {detailMode === 'full' && stayHotel.address && (
                <span className="text-slate-400 truncate">
                  （{stayHotel.address}）
                </span>
              )}
            </div>
          )}
          {day.luggageNote?.trim() && (
            <div className="flex items-center gap-1 text-slate-600 truncate">
              <Luggage className="w-3 h-3 text-slate-500 shrink-0" />
              <span className="truncate">行李：{day.luggageNote.trim()}</span>
            </div>
          )}
        </div>
      )}

      <div className={`px-3 py-2 ${continuous ? '' : 'flex-1 min-h-0 overflow-hidden'}`}>
        {card.leftStops.length === 0 ? (
          <div className="h-full flex flex-col justify-between">
            <div className="text-[10.5px] text-slate-400 italic pt-1">
              自由活动 / 暂未排点
            </div>
            {card.showDayNote && (
              <div className="pt-1.5 border-t border-slate-200/80 text-[9.5px] text-slate-700">
                <span className="whitespace-pre-line">{card.footer}</span>
              </div>
            )}
          </div>
        ) : isWide ? (
          <div className="grid grid-cols-2 gap-3.5 h-full">
            <div className="overflow-hidden">
              <DayStopColumnView
                entries={card.leftStops}
                dayColor={day.color}
                colorTheme={colorTheme}
                detailMode={detailMode}
                showCost={showCost}
                incomingLabel={card.partIndex > 0 ? '接上页' : null}
                dayNote={
                  card.showDayNote && card.rightStops.length === 0
                    ? card.footer
                    : null
                }
              />
            </div>
            <div className="border-l border-dashed border-slate-200 pl-3 overflow-hidden">
              {card.rightStops.length > 0 && (
                <DayStopColumnView
                  entries={card.rightStops}
                  dayColor={day.color}
                  colorTheme={colorTheme}
                  detailMode={detailMode}
                  showCost={showCost}
                  incomingLabel="接左栏"
                  dayNote={card.showDayNote ? card.footer : null}
                />
              )}
            </div>
          </div>
        ) : (
          <div className="overflow-hidden">
            <DayStopColumnView
              entries={card.leftStops}
              dayColor={day.color}
              colorTheme={colorTheme}
              detailMode={detailMode}
              showCost={showCost}
              incomingLabel={card.partIndex > 0 ? '接上页' : null}
              dayNote={card.showDayNote ? card.footer : null}
            />
          </div>
        )}
      </div>

      {showMemoBox && (
        <HandwrittenMemoStrip label="当日备忘 / 登机口 / 取票码" />
      )}
    </div>
  );
};

function BookletCover({
  trip,
  citiesLabel,
  colorTheme,
  back,
  journal = false,
}: CardRenderSharedProps & { back: boolean; journal?: boolean }) {
  const vivid = colorTheme === 'vivid';
  const start = trip.startDate || trip.days[0]?.date;
  const end = trip.days.at(-1)?.date;
  const dates = [start, end !== start && end].filter(Boolean).join(' — ');
  const title = trip.name.trim() || '旅行路书';
  const titleSize = title.length > 96 ? 11 : title.length > 42 ? 16 : title.length > 20 ? 22 : 30;
  return (
    <section
      aria-label={back ? '封底' : '封面'}
      className={`relative flex h-full flex-col overflow-hidden rounded-xl border p-6 ${vivid
        ? 'border-teal-950 bg-teal-950 text-white'
        : 'border-slate-400 bg-white text-slate-900'}`}
    >
      <div className="flex items-center justify-between border-b border-current/25 pb-3 text-[11px] font-semibold tracking-[0.18em]">
        <span>TRIPMAP</span>
        <span>{back ? '旅行手记' : journal ? '贴票手账' : '随身路书'}</span>
      </div>
      {back ? (
        <div className="mt-8 space-y-8">
          {['足迹', '同行', '留念'].map(label => (
            <div key={label} className="border-b border-dotted border-current/40 pb-1 text-[11px] tracking-widest">
              {label}
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-7">
          <div className="text-[12px] font-medium tracking-widest">{citiesLabel}</div>
          <h2 className="mt-3 line-clamp-6 break-all font-bold leading-snug" style={{ fontSize: titleSize }}>{title}</h2>
          <div className="mt-4 flex flex-wrap items-center gap-3 text-[11px] font-semibold tabular-nums">
            <span className="rounded border border-current/40 px-2 py-1">{trip.days.length} 天</span>
            {dates}
          </div>
        </div>
      )}
      <svg viewBox="0 0 348 170" aria-hidden="true"
        className={`absolute bottom-0 left-0 w-full ${vivid ? 'text-teal-200' : 'text-teal-800'}`}>
        <circle cx={back ? 90 : 260} cy="39" r="21" fill={colorTheme === 'mono' ? '#777' : vivid ? '#fcb970' : '#f8c88c'} />
        <g transform={back ? 'translate(348 0) scale(-1 1)' : undefined} fill="none" stroke="currentColor">
          <path d="M-2 78 54 36 75 54 141 8 204 62 228 43 285 86 350 57" strokeWidth="1.7" />
          <path d="m111 29 22 3 7 -8 10 11 12 -9 M36 50 53 51 61 42" />
          {[0, 11, 22, 33, 44, 55, 66, 77, 88].map(offset => (
            <path key={offset} transform={`translate(0 ${offset})`}
              d="M-2 107 Q62 43 156 81 T350 72" strokeOpacity={1 - offset / 120} />
          ))}
          <path d="M34 105 C60 68 133 136 180 95 S284 156 319 89" strokeWidth="2" strokeDasharray="4 4" />
          <circle cx="34" cy="105" r="4" fill="currentColor" />
          <circle cx="319" cy="89" r="4" fill="currentColor" />
        </g>
      </svg>
    </section>
  );
}

const JOURNAL_CARD_W = A4_HALF_W - JOURNAL_SPINE_PAD - JOURNAL_OUTER_PAD; // 349
const JOURNAL_CARD_H = A4_TOP_H - BOOKLET_PADDING * 2 - FOLIO_HEIGHT; // 495

function buildDotGridPath(width: number, height: number, step: number): string {
  const cols = Math.floor((width - step) / step);
  const startX = (width - cols * step) / 2;
  const startY = step * 0.7;
  const segments: string[] = [];
  for (let y = startY; y <= height - 6; y += step) {
    for (let x = startX; x <= width - 6; x += step) {
      segments.push(`M${x.toFixed(1)} ${y.toFixed(1)}h.01`);
    }
  }
  return segments.join('');
}

const DOT_GRID_PATHS: Record<JournalPaperSize, string> = {
  a6: buildDotGridPath(JOURNAL_CARD_W, JOURNAL_CARD_H, 18.9),
  a5: buildDotGridPath(JOURNAL_CARD_W, JOURNAL_CARD_H, 13.4),
};

function JournalBindingMarks({ spine, label = '装订位' }: { spine: 'left' | 'right'; label?: string }) {
  return (
    <div
      data-binding-marks={spine}
      style={spine === 'left' ? { left: 4, width: 20 } : { right: 4, width: 20 }}
      className="pointer-events-none absolute inset-y-0 flex items-center justify-center"
    >
      <svg viewBox="0 0 20 561" aria-hidden="true" className="h-full w-full text-slate-400">
        <line
          x1="10"
          y1="24"
          x2="10"
          y2="537"
          stroke="currentColor"
          strokeOpacity="0.22"
          strokeWidth="1"
          strokeDasharray="2 4"
        />
        {[135, 426].map((cy) => (
          <g key={cy} stroke="currentColor" strokeOpacity="0.65" strokeWidth="1.3" strokeLinecap="round">
            <line x1="10" y1={cy - 8} x2="10" y2={cy + 8} />
            <line x1="8.5" y1={cy - 8} x2="11.5" y2={cy - 8} />
            <line x1="8.5" y1={cy + 8} x2="11.5" y2={cy + 8} />
          </g>
        ))}
      </svg>
      <span
        style={{ writingMode: 'vertical-rl' }}
        className="absolute bg-white py-1.5 text-[8px] tracking-widest text-slate-400"
      >
        {label}
      </span>
    </div>
  );
}

function getFacingHeader(card: PrintableCard | undefined): {
  dotColor: string;
  title: string;
  subtitle: string;
} | null {
  if (!card) return null;
  if (card.kind === 'overview') {
    return { dotColor: '#0f172a', title: '行程总览', subtitle: '车票 · 机票 · 留念' };
  }
  if (card.kind === 'day') {
    const partSuffix = card.totalParts > 1 ? ` (${card.partIndex + 1}/${card.totalParts})` : '';
    const dateSuffix = card.day.date ? ` · ${formatShortDate(card.day.date)}` : '';
    return {
      dotColor: card.day.color,
      title: `DAY ${card.day.dayNumber}${partSuffix}${dateSuffix}`,
      subtitle: card.day.title || '票据 · 印章',
    };
  }
  const first = card.sections[0];
  const last = card.sections.at(-1);
  if (!first || !last) return null;
  if (first.day.dayNumber === last.day.dayNumber) {
    const dateSuffix = first.day.date ? ` · ${formatShortDate(first.day.date)}` : '';
    return {
      dotColor: first.day.color,
      title: `DAY ${first.day.dayNumber}${dateSuffix}`,
      subtitle: first.day.title || '票据 · 印章',
    };
  }
  return {
    dotColor: first.day.color,
    title: `DAY ${first.day.dayNumber}–${last.day.dayNumber}`,
    subtitle: '票据 · 印章',
  };
}

function JournalLeftPanel({
  card,
  leftStyle,
  showHeader,
  paperSize,
  colorTheme,
}: {
  card: PrintableCard | undefined;
  leftStyle: JournalLeftStyle;
  showHeader: boolean;
  paperSize: JournalPaperSize;
  colorTheme: PrintColorTheme;
}) {
  const header = showHeader ? getFacingHeader(card) : null;
  const vivid = colorTheme === 'vivid';
  const borderClass =
    leftStyle === 'frame'
      ? vivid
        ? 'border border-dashed border-slate-400/90'
        : 'border border-dashed border-slate-300/95'
      : leftStyle === 'grid'
      ? 'border border-slate-300/85'
      : 'border border-slate-200/95';

  return (
    <section
      aria-label="左侧票据页"
      data-left-style={leftStyle}
      className={`relative flex h-full w-full flex-col overflow-hidden rounded-xl bg-white ${borderClass}`}
    >
      {header && (
        <div
          className={`shrink-0 flex items-center justify-between gap-2 px-3 py-1.5 border-b border-dashed ${
            vivid ? 'border-slate-300/90 bg-slate-50/70' : 'border-slate-200/90'
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className="tripmap-day-dot w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: header.dotColor }}
            />
            <span className="text-[9.5px] font-semibold text-slate-700 shrink-0 tabular-nums">
              {header.title}
            </span>
          </div>
          <span className="text-[9px] text-slate-400 truncate">
            {header.subtitle}
          </span>
        </div>
      )}

      <div className="relative flex-1 min-h-0 overflow-hidden">
        {leftStyle === 'frame' && [
          { key: 'tl', className: 'top-3 left-3', d: 'M1 15V1H15' },
          { key: 'tr', className: 'top-3 right-3', d: 'M1 1H15V15' },
          { key: 'bl', className: 'bottom-3 left-3', d: 'M1 1V15H15' },
          { key: 'br', className: 'bottom-3 right-3', d: 'M15 1V15H1' },
        ].map((corner) => (
          <svg
            key={corner.key}
            viewBox="0 0 16 16"
            aria-hidden="true"
            className={`pointer-events-none absolute w-4 h-4 text-slate-400 ${corner.className}`}
          >
            <path
              d={corner.d}
              fill="none"
              stroke="currentColor"
              strokeOpacity="0.45"
              strokeWidth="1.25"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        ))}

        {leftStyle === 'grid' && (
          <svg
            width={JOURNAL_CARD_W}
            height={JOURNAL_CARD_H}
            viewBox={`0 0 ${JOURNAL_CARD_W} ${JOURNAL_CARD_H}`}
            aria-hidden="true"
            className="pointer-events-none block text-slate-400"
          >
            <path
              d={DOT_GRID_PATHS[paperSize]}
              fill="none"
              stroke="currentColor"
              strokeOpacity="0.28"
              strokeLinecap="round"
              strokeWidth={paperSize === 'a5' ? 1.15 : 1.5}
            />
          </svg>
        )}
      </div>

      {showHeader && leftStyle === 'frame' && (
        <div className="shrink-0 pb-2 text-center text-[8.5px] tracking-widest text-slate-400/70">
          贴票 · 盖章 · 随记
        </div>
      )}
    </section>
  );
}

const A4SheetView: React.FC<
  CardRenderSharedProps & {
    page: A4SheetPage;
    cards: PrintableCard[];
    showCutLines: boolean;
    journalLeftStyle?: JournalLeftStyle;
    showJournalLeftHeader?: boolean;
    paperSize?: JournalPaperSize;
    singleSidedJournal?: boolean;
    sheetRef?: (el: HTMLDivElement | null) => void;
    forPrint?: boolean;
  }
> = ({
  page,
  cards,
  showCutLines,
  journalLeftStyle = 'frame',
  showJournalLeftHeader = true,
  paperSize = 'a6',
  singleSidedJournal = false,
  sheetRef,
  forPrint = false,
  ...cardSharedProps
}) => {
  const cellPadding = showCutLines ? 20 : 12;
  const [topRow, bottomRow] = page.rows;
  const isLandscape = page.orientation === 'landscape';
  const sheetW = isLandscape ? A4_LANDSCAPE_WIDTH_PX : A4_WIDTH_PX;
  const sheetH = isLandscape ? A4_LANDSCAPE_HEIGHT_PX : A4_HEIGHT_PX;
  const booklet = topRow.kind === 'spread';
  const journal = topRow.kind === 'journal';
  const topNeedsVertCut = topRow.kind === 'pair' || topRow.kind === 'journal';
  const bottomNeedsVertCut = bottomRow !== null && (bottomRow.kind === 'pair' || bottomRow.kind === 'journal');

  const renderCard = (card: PrintableCard) => {
    if (card.kind === 'overview') return <OverviewCardView {...cardSharedProps} card={card} />;
    if (card.kind === 'day') return <DayCardView {...cardSharedProps} card={card} />;
    return (
      <div className="flex h-full flex-col gap-2">
        {card.sections.map(section => (
          <DayCardView key={section.cardKey} {...cardSharedProps} card={section} continuous showMemoBox={false} />
        ))}
        {cardSharedProps.showMemoBox && (
          <div className="mt-auto"><HandwrittenMemoStrip label="手写备忘" /></div>
        )}
      </div>
    );
  };

  const renderJournalPanel = (panel: JournalPanel, panelHeight: number) => {
    if (panel.kind === 'blank') return null;

    const spinePad = panel.spine === 'left'
      ? { paddingLeft: JOURNAL_SPINE_PAD, paddingRight: JOURNAL_OUTER_PAD }
      : { paddingLeft: JOURNAL_OUTER_PAD, paddingRight: JOURNAL_SPINE_PAD };

    const markLabel = singleSidedJournal && panel.kind === 'back' ? '反扣装订' : '装订位';

    return (
      <div
        className="relative box-border flex shrink-0 flex-col"
        style={{
          width: A4_HALF_W,
          height: panelHeight,
          paddingTop: BOOKLET_PADDING,
          paddingBottom: BOOKLET_PADDING,
          ...spinePad,
        }}
      >
        {panel.kind === 'front' || panel.kind === 'back' ? (
          <BookletCover {...cardSharedProps} back={panel.kind === 'back'} journal />
        ) : panel.kind === 'body' ? (
          <>
            <div className="flex-1 min-h-0">{renderCard(cards[panel.pageNumber - 1])}</div>
            <div
              className="flex flex-row-reverse items-end gap-2 text-[10px] text-slate-500 tabular-nums"
              style={{ height: FOLIO_HEIGHT }}
            >
              <span className="font-semibold text-slate-700">{panel.pageNumber} / {cards.length}</span>
              <span>TripMap</span>
            </div>
          </>
        ) : (
          <>
            <div className="flex-1 min-h-0">
              <JournalLeftPanel
                card={cards[panel.forPage - 1]}
                leftStyle={journalLeftStyle}
                showHeader={showJournalLeftHeader}
                paperSize={paperSize}
                colorTheme={cardSharedProps.colorTheme}
              />
            </div>
            <div
              className="flex items-end gap-2 text-[10px] text-slate-500 tabular-nums"
              style={{ height: FOLIO_HEIGHT }}
            >
              {showJournalLeftHeader && <span>P{panel.forPage} · 留念</span>}
            </div>
          </>
        )}
        {showCutLines && <JournalBindingMarks spine={panel.spine} label={markLabel} />}
      </div>
    );
  };

  const renderRow = (row: A4SheetPage['rows'][number], heightPx: number) => {
    if (!row) {
      return (
        <div
          style={{ width: sheetW, height: heightPx }}
          className="box-border"
        />
      );
    }

    if (row.kind === 'spread') {
      return (
        <div className="flex" style={{ height: heightPx }}>
          {(['left', 'right'] as const).map(position => {
            const panel = row[position];
            return (
              <div key={position} className="flex flex-col box-border" style={{ width: A4_HALF_W, padding: BOOKLET_PADDING }}>
                {typeof panel === 'number' ? (
                  <>
                    <div className="flex-1 min-h-0">{renderCard(cards[panel - 1])}</div>
                    <div className={`flex items-end gap-2 text-[10px] text-slate-500 tabular-nums ${position === 'right' ? 'flex-row-reverse' : ''}`}
                      style={{ height: FOLIO_HEIGHT }}>
                      <span className="font-semibold text-slate-700">{panel} / {cards.length}</span>
                      <span>TripMap</span>
                    </div>
                  </>
                ) : panel !== 'blank' && (
                  <BookletCover {...cardSharedProps} back={panel === 'back'} />
                )}
              </div>
            );
          })}
        </div>
      );
    }

    if (row.kind === 'journal') {
      const slotH = isLandscape ? A4_LANDSCAPE_HEIGHT_PX : heightPx;
      return (
        <div className="flex box-border" style={{ width: sheetW, height: slotH }}>
          {(['left', 'right'] as const).map(position => {
            const panel = row[position];
            const slotW = isLandscape
              ? position === 'left'
                ? A4_TOP_H
                : A4_BOT_H
              : position === 'left'
              ? A4_HALF_W
              : A4_WIDTH_PX - A4_HALF_W;
            const inner = renderJournalPanel(panel, isLandscape ? A4_TOP_H : slotH);
            return (
              <div
                key={position}
                className="box-border flex shrink-0 items-center justify-center overflow-hidden"
                style={{ width: slotW, height: slotH }}
              >
                {isLandscape && inner ? (
                  <div
                    className="shrink-0"
                    style={{
                      transform: `scale(${A5_PANEL_SCALE})`,
                      transformOrigin: 'center center',
                    }}
                  >
                    {inner}
                  </div>
                ) : (
                  inner
                )}
              </div>
            );
          })}
        </div>
      );
    }

    if (row.kind === 'wide') {
      return (
        <div
          style={{
            width: A4_WIDTH_PX,
            height: heightPx,
            padding: cellPadding,
          }}
          className="box-border"
        >
          {renderCard(row.card)}
        </div>
      );
    }

    return (
      <div
        style={{ width: A4_WIDTH_PX, height: heightPx }}
        className="flex box-border"
      >
        <div
          style={{
            width: A4_HALF_W,
            height: heightPx,
            padding: cellPadding,
          }}
          className="box-border shrink-0"
        >
          {renderCard(row.left)}
        </div>
        <div
          style={{
            width: A4_WIDTH_PX - A4_HALF_W,
            height: heightPx,
            padding: cellPadding,
          }}
          className="box-border shrink-0"
        >
          {row.right ? renderCard(row.right) : null}
        </div>
      </div>
    );
  };

  return (
    <div
      ref={sheetRef}
      data-print-color={cardSharedProps.colorTheme}
      data-print-orientation={isLandscape ? 'landscape' : 'portrait'}
      style={{ width: sheetW, height: sheetH }}
      className={`relative bg-white shrink-0 box-border overflow-hidden select-none ${
        forPrint
          ? `tripmap-a4-print-page${isLandscape ? ' tripmap-a4-print-page--landscape' : ''}`
          : 'shadow-lg ring-1 ring-slate-300/90'
      }`}
    >
      {isLandscape ? (
        <div className="flex w-full h-full">
          {renderRow(topRow, A4_LANDSCAPE_HEIGHT_PX)}
        </div>
      ) : (
        <div className="flex flex-col w-full h-full">
          {renderRow(topRow, A4_TOP_H)}
          {renderRow(bottomRow, A4_BOT_H)}
        </div>
      )}

      {/* Cut lines & safe-margin registration guides */}
      {showCutLines && (
        <div className="pointer-events-none absolute inset-0">
          {isLandscape ? (
            <>
              <div
                style={{ left: A4_TOP_H, top: 0, height: A4_LANDSCAPE_HEIGHT_PX }}
                className="absolute border-l border-dashed border-slate-300"
              />
              <span
                style={{ left: A4_TOP_H - 5, top: 3 }}
                className="absolute text-[10px] leading-none text-slate-400 bg-white"
              >
                ✂
              </span>
              <span
                style={{ left: A4_TOP_H - 5, bottom: 3 }}
                className="absolute text-[10px] leading-none text-slate-400 bg-white"
              >
                ✂
              </span>
            </>
          ) : (
            <>
              {/* Horizontal center cut line (between top half & bottom half) */}
              <div
                style={{ top: A4_TOP_H }}
                className="absolute left-0 right-0 border-t border-dashed border-slate-300"
              />
              <span
                style={{ top: A4_TOP_H - 7, left: 4 }}
                className="absolute text-[10px] leading-none text-slate-400 bg-white px-0.5"
              >
                ✂
              </span>
              <span
                style={{ top: A4_TOP_H - 7, right: 4 }}
                className="absolute text-[10px] leading-none text-slate-400 bg-white px-0.5"
              >
                ✂
              </span>

              {page.rows.map((row, index) => row?.kind === 'spread' && (
                <div key={row.layer + row.side}
                  style={{ left: A4_HALF_W, top: index === 0 ? 0 : A4_TOP_H, height: index === 0 ? A4_TOP_H : A4_BOT_H }}
                  className="absolute border-l border-dotted border-slate-400">
                  <span style={{ writingMode: 'vertical-rl' }}
                    className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white py-2 text-[9px] tracking-widest text-slate-500">
                    第 {row.layer} 层{row.side}面 · 对折装订
                  </span>
                </div>
              ))}

              {/* Vertical center cut line for TOP row (only when it has 2 quarter cards or journal panels) */}
              {topNeedsVertCut && (
                <>
                  <div
                    style={{ left: A4_HALF_W, top: 0, height: A4_TOP_H }}
                    className="absolute border-l border-dashed border-slate-300"
                  />
                  <span
                    style={{ left: A4_HALF_W - 5, top: 3 }}
                    className="absolute text-[10px] leading-none text-slate-400 bg-white"
                  >
                    ✂
                  </span>
                </>
              )}

              {/* Vertical center cut line for BOTTOM row (only when it has 2 quarter cards or journal panels) */}
              {bottomNeedsVertCut && (
                <>
                  <div
                    style={{ left: A4_HALF_W, top: A4_TOP_H, height: A4_BOT_H }}
                    className="absolute border-l border-dashed border-slate-300"
                  />
                  <span
                    style={{ left: A4_HALF_W - 5, bottom: 3 }}
                    className="absolute text-[10px] leading-none text-slate-400 bg-white"
                  >
                    ✂
                  </span>
                </>
              )}
            </>
          )}

          {/* Subtle corner registration marks at 12px from edges */}
          <div className="absolute top-2.5 left-2.5 w-2.5 h-2.5 border-t border-l border-slate-300" />
          <div className="absolute top-2.5 right-2.5 w-2.5 h-2.5 border-t border-r border-slate-300" />
          <div className="absolute bottom-2.5 left-2.5 w-2.5 h-2.5 border-b border-l border-slate-300" />
          <div className="absolute bottom-2.5 right-2.5 w-2.5 h-2.5 border-b border-r border-slate-300" />
        </div>
      )}

      {/* Discreet page footer tucked into bottom safe margin */}
      {!booklet && !journal && <div className="pointer-events-none absolute bottom-1 right-5 text-[8.5px] text-slate-400">
        TripMap · A4 便携行程卡 · 第 {page.pageNumber}/{page.totalPages} 页
      </div>}
    </div>
  );
};

function tripCost(trip: TripPlan, placeById: Record<string, PlaceItem>) {
  const n = Math.max(1, trip.travelersCount || 1);
  let hotelSum = 0;
  let transSum = 0;
  const visited = new Set<string>();

  if (trip.outboundFlight?.cost) transSum += trip.outboundFlight.cost * n;
  if (trip.returnFlight?.cost) transSum += trip.returnFlight.cost * n;

  trip.days.forEach((d) => {
    if (d.stayHotelId && placeById[d.stayHotelId]) {
      hotelSum += placeById[d.stayHotelId].cost || 0;
    }
    d.stops.forEach((s) => { visited.add(s.placeId); });
    for (let i = 0; i < d.stops.length - 1; i++) {
      const seg = d.segments[`${d.stops[i].id}__${d.stops[i + 1].id}`];
      if (seg?.cost) {
        transSum += seg.mode === 'taxi' ? seg.cost : seg.cost * n;
      }
    }
  });

  let ticketSum = 0;
  visited.forEach((pid) => {
    const p = placeById[pid];
    if (p && p.category !== 'hotel' && p.cost) {
      ticketSum += p.cost * n;
    }
  });

  const total = hotelSum + transSum + ticketSum;
  return { total, perPerson: Math.round(total / n) };
}

export const ExportItineraryModal: React.FC<ExportItineraryModalProps> = ({
  isOpen,
  trip,
  existingTripIds,
  shareActive = false,
  jevConfigured = false,
  onShareActiveChange,
  onClose,
  onImportTripJson,
}) => {
  const posterRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<(HTMLDivElement | null)[]>([]);

  const [viewMode, setViewMode] = useState<ExportViewMode>('a4');
  const [layout, setLayout] = useState<PrintLayout>('duplex');
  const [bookletSide, setBookletSide] = useState<'duplex' | 'single'>('duplex');
  const [journalSide, setJournalSide] = useState<'single' | 'duplex'>('single');
  const [paperSize, setPaperSize] = useState<JournalPaperSize>('a6');
  const [journalLeftStyle, setJournalLeftStyle] = useState<JournalLeftStyle>('frame');
  const [showJournalLeftHeader, setShowJournalLeftHeader] = useState(true);
  const [categories, setCategories] = useState(PRINT_CATEGORIES);
  const [detailMode, setDetailMode] = useState<ExportDetailMode>('full');
  const [pagination, setPagination] = useState<DayPagination>('daily');
  const [colorTheme, setColorTheme] = useState<PrintColorTheme>('eco');
  const [showCutLines, setShowCutLines] = useState(true);
  const [showMemoBox, setShowMemoBox] = useState(true);
  const [showCost, setShowCost] = useState(false);
  const [sizeOverrides, setSizeOverrides] = useState<
    Record<string, CardSizeOverride>
  >({});

  const [exportingImg, setExportingImg] = useState(false);
  const [exportStatus, setExportStatus] = useState('');
  const [copiedMd, setCopiedMd] = useState(false);

  const layoutFamily: 'booklet' | 'journal' | 'cards' =
    layout === 'cards' ? 'cards' : isJournalLayout(layout) ? 'journal' : 'booklet';
  const printSide: 'duplex' | 'single' =
    layout === 'single' || layout === 'journal-single' ? 'single' : 'duplex';
  const isJournal = isJournalLayout(layout);
  const isDuplex = layout === 'duplex' || layout === 'journal-duplex';
  const isLandscape = isJournal && paperSize === 'a5';
  const sheetWidthPx = isLandscape ? A4_LANDSCAPE_WIDTH_PX : A4_WIDTH_PX;
  const sheetHeightPx = isLandscape ? A4_LANDSCAPE_HEIGHT_PX : A4_HEIGHT_PX;

  // Scale only the preview wrapper. PNG capture and print keep the original A4 dimensions.
  const [preview, setPreview] = useState<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    if (!preview) return;
    const update = () => setScale(Math.min(1, preview.clientWidth / sheetWidthPx));
    update();
    const observer = new ResizeObserver(([entry]) => {
      setScale(Math.min(1, entry.contentRect.width / sheetWidthPx));
    });
    observer.observe(preview);
    return () => observer.disconnect();
  }, [preview, sheetWidthPx]);

  // Cleanup print class on unmount or afterprint
  useEffect(() => {
    const handleAfterPrint = () => {
      document.body.classList.remove('tripmap-printing-a4', 'tripmap-printing-a4-landscape');
    };
    window.addEventListener('afterprint', handleAfterPrint);
    return () => {
      window.removeEventListener('afterprint', handleAfterPrint);
      document.body.classList.remove('tripmap-printing-a4', 'tripmap-printing-a4-landscape');
    };
  }, []);

  const placeById = useMemo(
    () => Object.fromEntries(trip.places.map((p) => [p.id, p])),
    [trip.places]
  );

  const bookingAlerts = useMemo(() => bookingPlaces(trip), [trip]);
  const roundTripRows = getRoundTripRows(trip);
  const roundTripHeading = getRoundTripHeading(roundTripRows);

  const totalSummary = useMemo(() => tripCost(trip, placeById), [trip, placeById]);

  const citiesLabel = useMemo(
    () => formatTripCitiesLabel(getTripCities(trip)),
    [trip]
  );

  const printMemo = detailMode === 'full' && showMemoBox;
  const printCost = detailMode === 'full' && showCost;
  const printOptions = useMemo(() => ({
    layout, paperSize, pagination, categories, detailMode, showCutLines,
    showMemoBox: printMemo, showCost: printCost, sizeOverrides,
  }), [layout, paperSize, pagination, categories, detailMode, showCutLines, printMemo, printCost, sizeOverrides]);

  const [stopHeights, setStopHeights] = useState<Map<string, number[]>>();
  // The preview uses a fixed print width. Measure once per content change so wrapped
  // names and notes use their actual height, independent of screen zoom and page order.
  useLayoutEffect(() => {
    if (!preview || !trip.days.length || printOptions.pagination !== 'continuous') return;
    const heights = new Map<string, number[]>();
    for (const section of preview.querySelectorAll<HTMLElement>('[data-flow-day]')) {
      const id = section.dataset.flowDay;
      if (id === undefined) continue;
      const day = heights.get(id) ?? [];
      for (const stop of section.querySelectorAll<HTMLElement>('[data-stop-order]')) {
        day[Number(stop.dataset.stopOrder) - 1] = stop.offsetHeight;
      }
      heights.set(id, day);
    }
    setStopHeights(heights);
  }, [preview, printOptions, trip]);

  const a4Plan = useMemo(
    () => buildA4PrintablePages(trip, placeById, bookingAlerts, { ...printOptions, stopHeights }),
    [trip, placeById, bookingAlerts, printOptions, stopHeights]
  );

  const hasManualOverride = useMemo(
    () => Object.values(sizeOverrides).some((v) => v && v !== 'auto'),
    [sizeOverrides]
  );

  const markdownText = useMemo(() => {
    const lines: string[] = [];
    lines.push(`# 🗺️ ${trip.name}`);
    lines.push(
      `> 🛫 出发：${trip.departureCity || '待定'} → 📍 目的地：${citiesLabel} ｜ 👥 同行：${trip.travelersCount}人${
        showCost
          ? ` ｜ 💰 预估人均：¥${totalSummary.perPerson}（总计 ¥${totalSummary.total}）`
          : ''
      }`
    );
    lines.push('');

    if (trip.outboundFlight || trip.returnFlight) {
      const legs = [
        { tag: '去程', f: trip.outboundFlight },
        { tag: '返程', f: trip.returnFlight },
      ].filter((x): x is { tag: string; f: NonNullable<TripPlan['outboundFlight']> } =>
        Boolean(x.f)
      );
      const allTrain = legs.every((x) => isTrainTransport(x.f));
      const allFlight = legs.every((x) => !isTrainTransport(x.f));
      lines.push(
        allTrain
          ? '## 🚄 往返火车时刻'
          : allFlight
          ? '## ✈️ 往返航班时刻'
          : '## ✈️🚄 往返大交通时刻'
      );
      legs.forEach(({ tag, f }) => {
        const isTrain = isTrainTransport(f);
        const daySuffix =
          f.arriveDayDiff && f.arriveDayDiff > 0 ? `(+${f.arriveDayDiff}天)` : '';
        const depExtra = f.depTerminal
          ? isTrain
            ? `(${f.depTerminal})`
            : f.depTerminal
          : '';
        const arrExtra = !isTrain && f.arrTerminal ? f.arrTerminal : '';
        const seatExtra = isTrain && f.seatInfo ? ` · ${f.seatInfo}` : '';
        lines.push(
          `- **${getTransportEmoji(f)} ${tag} (${f.date || '待定'})**：${f.airline} **${
            f.flightNo
          }** ｜ ${f.depTime || '--:--'} ${f.depAirport}${depExtra} → ${
            f.arrTime || '--:--'
          }${daySuffix} ${f.arrAirport}${arrExtra}${seatExtra}${
            showCost && f.cost ? `（¥${f.cost}/人）` : ''
          }`
        );
      });
      lines.push('');
    }

    if (bookingAlerts.length > 0) {
      lines.push('## ⚠️ 行前必看预约清单');
      bookingAlerts.forEach((p) => {
        lines.push(
          `- **${p.name}**：${p.bookingNote || '需提前预约抢票'}`
        );
      });
      lines.push('');
    }

    trip.days.forEach((d) => {
      const stayHotel = d.stayHotelId ? placeById[d.stayHotelId] : null;
      lines.push(
        `## 📅 Day ${d.dayNumber}${d.date ? ` (${d.date})` : ''} · ${d.title}`
      );
      if (stayHotel) {
        lines.push(`- 🏨 **当晚住宿**：${stayHotel.name}（${stayHotel.address}）`);
      }
      if (d.luggageNote) {
        lines.push(`- 🧳 **行李安排**：${d.luggageNote}`);
      }
      if (d.dayNote) {
        lines.push(`- 💡 **今日提醒**：${d.dayNote}`);
      }
      lines.push('');

      d.stops.forEach((st, idx) => {
        const p = placeById[st.placeId];
        if (!p) return;
        const meta = CATEGORY_META[p.category];
        const slot = st.timeSlot ? `[${st.timeSlot}] ` : '';
        const durMins = getStopMinutes(st, p);
        const dur =
          durMins > 0 ? `（建议玩 ${formatDuration(durMins)}）` : '';
        lines.push(`${idx + 1}. ${slot}${meta.emoji} **${p.name}**${dur}`);
        if (st.stopMemo) lines.push(`   - 🤖 行程提示：${st.stopMemo}`);
        if (p.openingHours) lines.push(`   - 🕒 开放时间：${p.openingHours}`);
        if (p.notes) lines.push(`   - 📝 攻略贴士：${p.notes}`);

        const nextSt = d.stops[idx + 1];
        if (nextSt) {
          const seg = d.segments[`${st.id}__${nextSt.id}`];
          if (seg) {
            const tm = TRANSPORT_META[seg.mode];
            lines.push(
              `   - ⬇ *${tm.emoji} ${tm.short} ${formatDistance(
                seg.distanceMeters
              )} · 约 ${formatDuration(seg.durationMinutes)}${
                showCost && seg.cost ? ` · ¥${seg.cost}` : ''
              }${seg.transportNote ? `（${seg.transportNote}）` : ''}*`
            );
          }
        }
      });
      const names = alternativeNames(d, placeById);
      if (names) lines.push('', '**当天备选** · ' + names);
      lines.push('');
    });

    return lines.join('\n');
  }, [trip, citiesLabel, placeById, bookingAlerts, totalSummary, showCost]);

  if (!isOpen) return null;

  const safeTripName = trip.name.replace(/[\\/:*?"<>|]/g, '_');

  const triggerDownload = (dataUrl: string, filename: string) => {
    const link = document.createElement('a');
    link.download = filename;
    link.href = dataUrl;
    link.click();
  };

  const handleDownloadSingleA4Page = async (pageIdx: number) => {
    const el = pageRefs.current[pageIdx];
    if (!el) return;
    setExportingImg(true);
    setExportStatus(`正在生成第 ${pageIdx + 1} 页...`);
    try {
      const dataUrl = await toPng(el, {
        cacheBust: true,
        pixelRatio: 3,
        width: sheetWidthPx,
        height: sheetHeightPx,
        backgroundColor: '#ffffff',
      });
      const suffix =
        a4Plan.pages.length > 1 ? `_P${pageIdx + 1}` : '';
      triggerDownload(dataUrl, `${safeTripName}_${a4Name}${suffix}.png`);
    } catch (err) {
      console.error('Export A4 PNG failed:', err);
      toast.danger('导出 A4 图片失败，请重试或改用「打印 / 另存 PDF」');
    } finally {
      setExportingImg(false);
      setExportStatus('');
    }
  };

  const handleDownloadAllA4Pages = async () => {
    if (a4Plan.pages.length === 0) return;
    setExportingImg(true);
    try {
      for (let i = 0; i < a4Plan.pages.length; i++) {
        const el = pageRefs.current[i];
        if (!el) continue;
        setExportStatus(
          a4Plan.pages.length > 1
            ? `导出第 ${i + 1}/${a4Plan.pages.length} 页...`
            : '正在生成 300DPI A4 图...'
        );
        const dataUrl = await toPng(el, {
          cacheBust: true,
          pixelRatio: 3,
          width: sheetWidthPx,
          height: sheetHeightPx,
          backgroundColor: '#ffffff',
        });
        const suffix = a4Plan.pages.length > 1 ? `_P${i + 1}` : '';
        triggerDownload(dataUrl, `${safeTripName}_${a4Name}${suffix}.png`);
        if (i < a4Plan.pages.length - 1) {
          await new Promise((r) => setTimeout(r, 280));
        }
      }
    } catch (err) {
      console.error('Export all A4 PNGs failed:', err);
      toast.danger('导出 A4 图片失败，请重试或改用「打印 / 另存 PDF」');
    } finally {
      setExportingImg(false);
      setExportStatus('');
    }
  };

  const handlePrintA4 = () => {
    document.body.classList.add('tripmap-printing-a4');
    document.body.classList.toggle('tripmap-printing-a4-landscape', isLandscape);
    // Allow browser a frame to paint portal before invoking print dialog
    requestAnimationFrame(() => {
      window.print();
    });
  };

  const handleLayoutFamilyChange = (family: 'booklet' | 'journal' | 'cards') => {
    if (family === 'cards') setLayout('cards');
    else if (family === 'booklet') setLayout(bookletSide);
    else setLayout(journalSide === 'duplex' ? 'journal-duplex' : 'journal-single');
  };

  const handlePrintSideChange = (side: 'duplex' | 'single') => {
    if (layoutFamily === 'booklet') {
      setBookletSide(side);
      setLayout(side);
    } else if (layoutFamily === 'journal') {
      setJournalSide(side);
      setLayout(side === 'duplex' ? 'journal-duplex' : 'journal-single');
    }
  };

  const handleDownloadLongPng = async () => {
    if (!posterRef.current) return;
    setExportingImg(true);
    setExportStatus('正在生成完整长图...');
    try {
      const node = posterRef.current;
      const fullWidth = Math.ceil(node.scrollWidth);
      const fullHeight = Math.ceil(node.scrollHeight);
      const dataUrl = await toPng(node, {
        cacheBust: true,
        pixelRatio: 2,
        width: fullWidth,
        height: fullHeight,
        backgroundColor: POSTER_BG,
        style: {
          height: `${fullHeight}px`,
          maxHeight: 'none',
          overflow: 'visible',
        },
      });
      triggerDownload(dataUrl, `${safeTripName}_完整长图行程单.png`);
    } catch (err) {
      console.error('Export long PNG failed:', err);
      toast.danger('导出高清长图失败，请重试');
    } finally {
      setExportingImg(false);
      setExportStatus('');
    }
  };

  const handleToggleCardSpan = (
    cardKey: string,
    effectiveSpan: 'quarter' | 'wide',
    autoSpan: 'quarter' | 'wide'
  ) => {
    const nextSpan = effectiveSpan === 'quarter' ? 'wide' : 'quarter';
    setSizeOverrides((prev) => ({
      ...prev,
      [cardKey]: nextSpan === autoSpan ? 'auto' : nextSpan,
    }));
  };

  const handleCopyMarkdown = async () => {
    const ok = await copyTextToClipboard(markdownText);
    if (ok) {
      setCopiedMd(true);
      setTimeout(() => setCopiedMd(false), 2200);
    } else {
      toast.danger('复制失败，请检查剪贴板权限');
    }
  };

  const handleDownloadJson = () => {
    downloadTripJson(trip);
  };

  const handleImportJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    try {
      const imported = await readTripFile(file, existingTripIds);
      await onImportTripJson(imported);
      onClose();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '行程文件格式不正确');
    }
  };

  const a4Name =
    layout === 'cards'
      ? 'A4行程卡'
      : layout === 'duplex'
      ? 'A4双面路书'
      : layout === 'single'
      ? 'A4单面路书'
      : layout === 'journal-duplex'
      ? `${paperSize.toUpperCase()}双面手账路书`
      : `${paperSize.toUpperCase()}单面手账路书`;
  const layers = bookletLayers(a4Plan.cards.length);
  const sheetCount = a4Plan.pages.length / (isDuplex ? 2 : 1);
  const sharedCardProps = {
    cards: a4Plan.cards,
    trip: a4Plan.trip,
    citiesLabel,
    totalSummary: printCost ? tripCost(a4Plan.trip, placeById) : totalSummary,
    detailMode,
    colorTheme,
    showMemoBox: printMemo,
    showCost: printCost,
  };

  return (
    <>
      <Modal
        title="导出行程"
        onDismiss={() => { if (!exportingImg) onClose(); }}
        className="w-full max-w-5xl max-h-[94dvh]"
      >
          <div className="flex flex-wrap items-center justify-between gap-2.5 px-5 py-3.5 border-b border-separator shrink-0">
            <div className="flex items-center gap-3">
              <div>
                <h2 className="text-base font-semibold text-foreground">导出便携行程单</h2>
                <p className="text-[11px] text-muted">
                  打印随身路书、贴票手账、裁切卡，或保存手机长图
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {viewMode === 'a4' ? (
                <>
                  <Button variant="primary" size="sm"
                    type="button"
                    onPress={handleDownloadAllA4Pages}
                    isDisabled={exportingImg}
                    className="text-xs flex gap-1.5"
                  >
                    {exportingImg ? (
                      <Spinner aria-label="加载中" className="w-4 h-4" />
                    ) : (
                      <ImageIcon className="w-4 h-4" />
                    )}
                    {exportingImg
                      ? exportStatus || '生成中...'
                      : a4Plan.pages.length > 1
                      ? `下载 A4 高清图 (${a4Plan.pages.length}张 PNG)`
                      : '下载 A4 高清图 (PNG)'}
                  </Button>

                  <Button variant="secondary" size="sm"
                    type="button"
                    onPress={handlePrintA4}
                    className="px-3.5 py-2 text-xs font-semibold text-foreground flex items-center gap-1.5 min-w-0"
                    aria-label="直接调用系统打印或另存为精确 A4 分页 PDF"
                  >
                    <Printer className="w-4 h-4 text-muted" />
                    打印 / 存 PDF
                  </Button>
                </>
              ) : viewMode === 'long' ? (
                <Button variant="primary" size="sm"
                  type="button"
                  onPress={handleDownloadLongPng}
                  isDisabled={exportingImg}
                  className="text-xs flex gap-1.5"
                >
                  {exportingImg ? (
                    <Spinner aria-label="加载中" className="w-4 h-4" />
                  ) : (
                    <ImageIcon className="w-4 h-4" />
                  )}
                  {exportingImg ? exportStatus || '生成中...' : '下载完整高清长图 (PNG)'}
                </Button>
              ) : null}

              <Button variant="secondary" size="sm"
                type="button"
                onPress={handleCopyMarkdown}
                className="px-3 py-2 text-xs font-semibold text-slate-800 flex items-center gap-1.5 min-w-0"
              >
                {copiedMd ? (
                  <Check className="w-4 h-4 text-emerald-600" />
                ) : (
                  <Copy className="w-4 h-4 text-slate-600" />
                )}
                {copiedMd ? '已复制' : '复制 Markdown'}
              </Button>

              <Button variant="ghost" size="sm"
                type="button"
                onPress={handleDownloadJson}
                className="px-2.5 py-2 text-xs font-medium hover:bg-surface-secondary text-slate-700 flex items-center gap-1 min-w-0"
                aria-label="备份工程文件"
              >
                <Download className="w-3.5 h-3.5" /> 备份
              </Button>

              <label
                className="button button--ghost button--sm px-2.5 py-2 text-xs font-medium hover:bg-surface-secondary text-slate-700 flex items-center gap-1 min-w-0 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent"
                title="导入他人分享的行程文件"
              >
                <Upload className="w-3.5 h-3.5" /> 导入
                <input
                  type="file"
                  accept=".json"
                  onChange={handleImportJsonFile}
                  className="sr-only"
                />
              </label>

              <Button variant="ghost" isIconOnly size="sm"
                type="button"
                onPress={onClose}
                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-surface-secondary ml-0.5 min-w-0"
                aria-label="关闭导出弹窗"
              >
                <X className="w-4 h-4" />
              </Button>
            </div>
          </div>

        <div className="flex min-h-0 flex-1 flex-col max-sm:block max-sm:overflow-auto">
          {/* Mode & Print Options Toolbar */}
          <div className="border-b border-separator px-5 py-2.5 space-y-2 shrink-0 sm:max-h-[40dvh] sm:overflow-y-auto">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Segments label="导出方式" value={viewMode} onChange={setViewMode} className="max-w-full overflow-x-auto no-scrollbar gap-0">
                <ToggleButton id="a4" className="font-semibold shrink-0">
                  <LayoutGrid className="w-3.5 h-3.5" />
                  A4 路书
                  <span
                    className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                      viewMode === 'a4'
                        ? 'bg-slate-900/[0.06] text-slate-700'
                        : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {sheetCount} 张纸
                  </span>
                </ToggleButton>
                <ToggleButton id="long" className="font-semibold shrink-0">
                  <Smartphone className="w-3.5 h-3.5" />
                  手机长图
                </ToggleButton>
                <ToggleButton id="share" className="font-semibold shrink-0">
                  <Globe className="w-3.5 h-3.5" />
                  公开分享
                  {shareActive && (
                    <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                  )}
                </ToggleButton>
              </Segments>

              {viewMode === 'a4' && (
                <div className="flex flex-wrap items-center gap-2">
                  <Segments label="打印布局" value={layoutFamily} onChange={handleLayoutFamilyChange} className="gap-0">
                    <ToggleButton id="booklet">对折小册</ToggleButton>
                    <ToggleButton id="journal">贴票手账</ToggleButton>
                    <ToggleButton id="cards">裁切卡</ToggleButton>
                  </Segments>
                  {layoutFamily !== 'cards' && (
                    <Segments label="单双面" value={printSide} onChange={handlePrintSideChange} className="gap-0">
                      <ToggleButton id="duplex">双面打印</ToggleButton>
                      <ToggleButton id="single">单面打印</ToggleButton>
                    </Segments>
                  )}
                </div>
              )}
            </div>

            {viewMode !== 'share' && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {viewMode === 'a4' && (
                  <>
                    {isJournal && (
                      <Segments label="成品尺寸" value={paperSize} onChange={setPaperSize} className="gap-0">
                        <ToggleButton id="a6">A6 口袋</ToggleButton>
                        <ToggleButton id="a5">A5 手账</ToggleButton>
                      </Segments>
                    )}

                    {layout === 'journal-duplex' && (
                      <>
                        <Segments label="左页样式" value={journalLeftStyle} onChange={setJournalLeftStyle} className="gap-0">
                          <ToggleButton id="frame">票据框</ToggleButton>
                          <ToggleButton id="grid">点阵</ToggleButton>
                          <ToggleButton id="minimal">纯框</ToggleButton>
                        </Segments>
                        <Checkbox className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-medium text-slate-700 cursor-pointer select-none"
                          isSelected={showJournalLeftHeader}
                          onChange={selected => setShowJournalLeftHeader(selected)}
                        >
                          <Checkbox.Content>
                            <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                            左页页眉
                          </Checkbox.Content>
                        </Checkbox>
                      </>
                    )}

                    <Segments label="分页方式" value={pagination} onChange={setPagination} className="gap-0">
                      <ToggleButton id="daily">按天分页</ToggleButton>
                      <ToggleButton id="continuous">连续排版</ToggleButton>
                    </Segments>

                    <Segments label="信息密度" value={detailMode} onChange={setDetailMode} className="gap-0">
                      <ToggleButton id="full">完整</ToggleButton>
                      <ToggleButton id="compact">精简</ToggleButton>
                      <ToggleButton id="routes">精简＋换乘</ToggleButton>
                    </Segments>

                    <Segments label="打印配色" value={colorTheme} onChange={setColorTheme} className="gap-0">
                      <ToggleButton id="eco">省墨</ToggleButton>
                      <ToggleButton id="mono">黑白</ToggleButton>
                      <ToggleButton id="vivid">彩色</ToggleButton>
                    </Segments>

                    <Checkbox className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-medium text-slate-700 cursor-pointer select-none"
                      isSelected={showCutLines}
                      onChange={selected => setShowCutLines(selected)}
                    >
                      <Checkbox.Content>
                        <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                        <Scissors className="w-3 h-3 text-slate-500" />
                        {layout === 'cards' ? '裁切线' : isJournal ? '裁切与装订位' : '裁切与折线'}
                      </Checkbox.Content>
                    </Checkbox>

                    {detailMode === 'full' && (
                      <Checkbox className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-medium text-slate-700 cursor-pointer select-none"
                        isSelected={showMemoBox}
                        onChange={selected => setShowMemoBox(selected)}
                      >
                        <Checkbox.Content>
                          <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                          手写区
                        </Checkbox.Content>
                      </Checkbox>
                    )}
                  </>
                )}

                {(viewMode !== 'a4' || detailMode === 'full') && (
                  <Checkbox className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-medium text-slate-700 cursor-pointer select-none"
                    isSelected={showCost}
                    onChange={selected => setShowCost(selected)}
                  >
                    <Checkbox.Content>
                      <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                      费用
                    </Checkbox.Content>
                  </Checkbox>
                )}
              </div>
            )}

            {viewMode === 'a4' && (
              <>
                <fieldset aria-label="保留地标" className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-muted mr-1">保留地标（可多选）</span>
                  {PRINT_CATEGORIES.map(category => {
                    const selected = categories.includes(category);
                    return (
                      <button type="button" key={category} aria-pressed={selected}
                        disabled={selected && categories.length === 1}
                        onClick={() => setCategories(selected ? categories.filter(c => c !== category) : [...categories, category])}
                        className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 border border-separator text-muted aria-pressed:border-accent/30 aria-pressed:bg-accent/10 aria-pressed:text-accent-soft-foreground">
                        <CategoryIcon category={category} className="size-3.5" />
                        {category === 'food' ? '餐厅' : CATEGORY_META[category].shortLabel}
                        {selected && <Check className="size-3" />}
                      </button>
                    );
                  })}
                  <button type="button" className="px-2 py-1 text-accent disabled:text-muted"
                    disabled={categories.length === PRINT_CATEGORIES.length} onClick={() => setCategories(PRINT_CATEGORIES)}>
                    全选
                  </button>
                  {detailMode !== 'full' && (
                    <span className="text-muted">{detailMode === 'compact' ? '仅保留时间、地点和停留时长' : '含相邻站点间的交通方式、用时和换乘路线'}</span>
                  )}
                </fieldset>
                {layout !== 'cards' && (
                  <div className="rounded-lg bg-surface-secondary px-3 py-2 text-[11px] leading-relaxed text-muted">
                    {isJournal ? (
                      layout === 'journal-single' ? (
                        <>
                          <strong className="text-foreground">正文 {a4Plan.cards.length} 页 · 含封面、封底共 {a4Plan.cards.length + 2} 面。</strong>
                          {paperSize === 'a5'
                            ? 'A4 横向按原尺寸单面打印，沿中线裁开为 A5 竖页。'
                            : 'A4 纵向按原尺寸单面打印，十字裁开为 A6 竖页。'}
                          将最后一张「封底」图案朝外反扣于最底，按页序叠放后沿左侧装订位钉合或打孔穿活页环；翻开后纸背自然留空贴票。
                        </>
                      ) : (
                        <>
                          <strong className="text-foreground">正文 {a4Plan.cards.length} 页 · 含封面、封底与左页贴票区共 {a4Plan.cards.length + 1} 张内页。</strong>
                          {paperSize === 'a5'
                            ? 'A4 横向按原尺寸双面打印（短边翻转），沿中线裁开为 A5 竖页。'
                            : 'A4 纵向按原尺寸双面打印（长边翻转），十字裁开为 A6 竖页。'}
                          按页序叠放后沿左侧装订位钉合或打孔穿活页环，翻开即左页贴票、右页看行程。
                        </>
                      )
                    ) : (
                      <>
                        <strong className="text-foreground">正文 {a4Plan.cards.length} 页 · 含封面、封底和补白共 {layers * 4} 面。</strong>
                        A4 纵向按原尺寸打印，
                        {layout === 'duplex'
                          ? '双面长边翻转。横裁后先取上半叠，再取下半叠，跳过空白半张。'
                          : '单面横裁后，将同一张的上下两半顶边对齐，空白面贴合。'}
                        沿竖线对折，按层号由外向内套叠，中缝装订。
                      </>
                    )}
                  </div>
                )}
              </>
            )}

            {/* Per-card 1/4 vs Wide horizontal toggle bar */}
            {viewMode === 'a4' && layout === 'cards' && pagination === 'daily' && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100 text-[11px]">
                <span className="text-slate-500 font-semibold flex items-center gap-1 mr-1">
                  <Columns2 className="w-3.5 h-3.5 text-slate-400" />
                  各卡占格（点击切换 1/4格 ↔ 横占2格）：
                </span>
                {a4Plan.controls.map((ctrl) => {
                  const isWide = ctrl.effectiveSpan === 'wide';
                  const isManual = ctrl.override !== 'auto';
                  return (
                    <Button variant="ghost" size="sm"
                      key={ctrl.cardKey}
                      type="button"
                      onPress={() =>
                        handleToggleCardSpan(
                          ctrl.cardKey,
                          ctrl.effectiveSpan,
                          ctrl.autoSpan
                        )
                      }
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border transition-colors cursor-pointer ${
                        isWide
                          ? 'bg-accent/10 border-accent/25 text-accent-soft-foreground'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                      aria-label={`当前：${isWide ? '横向占两格（A5双栏）' : '四分之一格（A6竖卡）'}${
                        isManual ? '（已手动切换）' : '（自动判定）'
                      }，点击切换`}
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: ctrl.color }}
                      />
                      <span className="font-semibold">{ctrl.label}</span>
                      <span
                        className={`text-[10px] px-1 rounded ${
                          isWide
                            ? 'bg-accent/15 text-accent-soft-foreground font-semibold'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {isWide ? '横2格' : '1/4格'}
                      </span>
                      {ctrl.partCount > 1 && (
                        <span className="text-[10px] text-amber-700 font-semibold">
                          ×{ctrl.partCount}卡
                        </span>
                      )}
                      {isManual && (
                        <span className="text-[9px] text-accent">手</span>
                      )}
                    </Button>
                  );
                })}
                {hasManualOverride && (
                  <Button variant="ghost" size="sm"
                    type="button"
                    onPress={() => setSizeOverrides({})}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[10.5px] font-semibold text-slate-500 hover:text-slate-900 hover:bg-slate-100 ml-1 min-w-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    恢复自动
                  </Button>
                )}
              </div>
            )}
          </div>

          <div className="flex-1 overflow-auto p-5 max-sm:pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] bg-surface-tertiary">
            {viewMode === 'share' ? (
              <TripSharePanel
                tripId={trip.id}
                trip={trip}
                jevConfigured={jevConfigured}
                onShareActiveChange={onShareActiveChange}
              />
            ) : viewMode === 'a4' ? (
              <div ref={setPreview} className="mx-auto flex w-full flex-col gap-6" style={{ maxWidth: sheetWidthPx }}>
                {a4Plan.pages.map((page, idx) => (
                  <div
                    key={page.pageNumber}
                    className="flex flex-col items-center gap-2"
                  >
                    <div className="w-full flex items-center justify-between gap-2 text-xs text-slate-600 px-1">
                      <span className="font-semibold text-slate-700 inline-flex items-center gap-1">
                        <FileText className="w-3.5 h-3.5 text-slate-500" />
                        {isLandscape ? 'A4 横向' : 'A4'} 第 {isDuplex ? Math.ceil(page.pageNumber / 2) : page.pageNumber} / {sheetCount} 张
                        {isDuplex && (idx % 2 ? ' · 反面' : ' · 正面')}
                        {layout === 'single' && ' · 上半正面 / 下半反面'}
                        {layout === 'journal-single' && ' · 单面 · 左侧装订'}
                        {layout === 'journal-duplex' && (idx % 2 ? '（左页贴票 / 封底）' : '（封面 / 右页行程）')}
                      </span>
                      <Button variant="secondary" size="sm"
                        type="button"
                        onPress={() => handleDownloadSingleA4Page(idx)}
                        isDisabled={exportingImg}
                        className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 flex items-center gap-1 min-w-0"
                      >
                        <Download className="w-3 h-3" />
                        仅下载第 {page.pageNumber} 页 PNG
                      </Button>
                    </div>

                    <div className="w-full overflow-clip" style={{ height: sheetHeightPx * scale }}>
                      <div className="origin-top-left" style={{ transform: `scale(${scale})` }}>
                        <A4SheetView
                          {...sharedCardProps}
                          page={page}
                          showCutLines={showCutLines}
                          journalLeftStyle={journalLeftStyle}
                          showJournalLeftHeader={showJournalLeftHeader}
                          paperSize={paperSize}
                          singleSidedJournal={layout === 'journal-single'}
                          sheetRef={(el) => {
                            pageRefs.current[idx] = el;
                          }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              /* Fixed Full-Height Mobile Long-Image Poster */
              <div className="flex justify-center items-start">
                <div
                  ref={posterRef}
                  className="w-[640px] shrink-0 self-start h-fit rounded-3xl p-6 space-y-3"
                  style={{ backgroundColor: POSTER_BG }}
                >
                  <div className="bg-white rounded-2xl p-5 flex items-center gap-4">
                    <span className="w-16 h-16 rounded-xl overflow-hidden shrink-0">
                      <CityCover seed={getTripCities(trip)[0] || trip.id} staticOnly />
                    </span>
                    <div className="min-w-0 space-y-1.5">
                      <div className="text-[11px] font-semibold text-[#9aa1ad] tracking-wide">
                        TripMap 旅行路书 · {citiesLabel} · {trip.days.length} 天行程
                      </div>
                      <h1 className="text-xl font-semibold text-[#16181d] leading-snug break-words">
                        {trip.name}
                      </h1>
                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-[#5f6672]">
                        {trip.departureCity && (
                          <span className="inline-flex items-center gap-1">
                            <PlaneTakeoff className="w-3.5 h-3.5 text-[#9aa1ad]" />
                            {trip.departureCity}出发
                          </span>
                        )}
                        {trip.startDate && (
                          <span className="inline-flex items-center gap-1">
                            <CalendarDays className="w-3.5 h-3.5 text-[#9aa1ad]" />
                            {trip.startDate}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1">
                          <Users className="w-3.5 h-3.5 text-[#9aa1ad]" />
                          {trip.travelersCount} 人
                        </span>
                        {showCost && (
                          <span className="inline-flex items-center gap-1">
                            <Wallet className="w-3.5 h-3.5 text-[#9aa1ad]" />
                            人均 ¥{totalSummary.perPerson}（总计 ¥{totalSummary.total}）
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Round-Trip Big Transport Schedule Card */}
                  {roundTripRows.length > 0 && (
                    <div className="bg-white rounded-2xl p-4 space-y-2">
                      <div className="text-xs font-semibold text-[#16181d] flex items-center gap-1.5">
                        <BigTransportGlyph
                          train={roundTripHeading.allTrain}
                          className="w-3.5 h-3.5 text-[#9aa1ad]"
                        />
                        {roundTripHeading.label}时刻
                        <span className="font-normal text-[#9aa1ad]">
                          {trip.departureCity || '出发地'} ⇄ {citiesLabel}
                        </span>
                      </div>
                      {roundTripRows.map(({ tag, f }) => {
                        const isTrain = isTrainTransport(f);
                        return (
                          <div
                            key={tag}
                            className="rounded-xl bg-surface-secondary px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                                  isTrain
                                    ? 'bg-violet-500/10 text-violet-700'
                                    : 'bg-sky-500/10 text-sky-700'
                                }`}
                              >
                                {tag}
                              </span>
                              <div className="min-w-0">
                                <div className="font-semibold text-[#16181d] truncate">
                                  {f.flightNo}
                                  {f.airline ? ` · ${f.airline}` : ''}
                                </div>
                                <div className="text-[11px] text-[#5f6672]">
                                  {f.date}
                                  {isTrain && f.seatInfo ? ` · ${f.seatInfo}` : ''}
                                  {showCost && f.cost ? ` · ¥${f.cost}/人` : ''}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-3 text-right shrink-0">
                              <div>
                                <div className="text-sm font-semibold text-[#16181d]">
                                  {f.depTime || '--:--'}
                                </div>
                                <div className="text-[11px] text-[#5f6672]">
                                  {f.depAirport}
                                  {f.depTerminal
                                    ? isTrain
                                      ? `(${f.depTerminal})`
                                      : f.depTerminal
                                    : ''}
                                </div>
                              </div>
                              <span className="text-[#9aa1ad]">→</span>
                              <div>
                                <div className="text-sm font-semibold text-[#16181d]">
                                  {f.arrTime || '--:--'}
                                  {f.arriveDayDiff && f.arriveDayDiff > 0 ? (
                                    <span className="text-[10px] text-orange-600 font-semibold ml-0.5">
                                      +{f.arriveDayDiff}天
                                    </span>
                                  ) : null}
                                </div>
                                <div className="text-[11px] text-[#5f6672]">
                                  {f.arrAirport}
                                  {!isTrain ? f.arrTerminal || '' : ''}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Advance Booking Checklist */}
                  {bookingAlerts.length > 0 && (
                    <div className="bg-white rounded-2xl p-4 space-y-2">
                      <div className="text-xs font-semibold text-[#16181d] flex items-center gap-1.5">
                        <AlertCircle className="w-3.5 h-3.5 text-amber-600" />
                        行前必看 · 预约抢票与订房提醒
                      </div>
                      <div className="space-y-1.5">
                        {bookingAlerts.map((p) => (
                          <div
                            key={p.id}
                            className="rounded-xl bg-amber-500/8 px-3 py-1.5 text-xs text-amber-800"
                          >
                            <span className="font-semibold">{p.name}</span>：
                            {p.bookingNote || '需提前预约'}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {trip.days.map((day) => {
                    const stayHotel = day.stayHotelId
                      ? placeById[day.stayHotelId]
                      : null;
                    let visitM = 0;
                    let transM = 0;
                    day.stops.forEach((s) => {
                      visitM += getStopMinutes(s, placeById[s.placeId]);
                    });
                    for (let i = 0; i < day.stops.length - 1; i++) {
                      transM +=
                        day.segments[`${day.stops[i].id}__${day.stops[i + 1].id}`]
                          ?.durationMinutes || 0;
                    }
                    const wl = assessDayWorkload(
                      visitM,
                      transM,
                      day.stops.length
                    );

                    return (
                      <div
                        key={day.id}
                        className="bg-white rounded-2xl overflow-hidden"
                      >
                        <div
                          className="h-1 w-full"
                          style={{ backgroundColor: day.color }}
                        />
                        <div className="p-5 space-y-3">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span
                                  className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold text-white"
                                  style={{ backgroundColor: day.color }}
                                >
                                  Day {day.dayNumber}
                                </span>
                                {day.date && (
                                  <span className="text-[11px] font-semibold text-[#5f6672]">
                                    {day.date}
                                  </span>
                                )}
                                <span
                                  className={`text-[10.5px] font-semibold px-2 py-0.5 rounded-full ${wl.bgClass} ${wl.textClass}`}
                                >
                                  {wl.badge}
                                </span>
                              </div>
                              <h3 className="text-base font-semibold text-[#16181d] mt-1 leading-snug">
                                {day.title || `第 ${day.dayNumber} 天`}
                              </h3>
                            </div>
                            <div className="text-right text-[11px] text-[#5f6672] shrink-0 leading-relaxed">
                              <div>{day.stops.length} 站</div>
                              <div>
                                玩 {formatDuration(visitM)} · 路 {formatDuration(transM)}
                              </div>
                            </div>
                          </div>

                          {(stayHotel || day.luggageNote) && (
                            <div className="rounded-xl bg-surface-secondary px-3 py-2 text-xs text-[#363b45] space-y-1">
                              {stayHotel && (
                                <div className="flex items-start gap-1.5">
                                  <BedDouble className="w-3.5 h-3.5 text-[#9aa1ad] shrink-0 mt-px" />
                                  <span>
                                    <span className="font-semibold">当晚住宿：{stayHotel.name}</span>
                                    {stayHotel.address && (
                                      <span className="text-[#5f6672]">
                                        （{stayHotel.address}）
                                      </span>
                                    )}
                                  </span>
                                </div>
                              )}
                              {day.luggageNote && (
                                <div className="flex items-start gap-1.5 text-[#5f6672]">
                                  <Luggage className="w-3.5 h-3.5 text-[#9aa1ad] shrink-0 mt-px" />
                                  <span>行李安排：{day.luggageNote}</span>
                                </div>
                              )}
                            </div>
                          )}

                          {day.stops.length === 0 ? (
                            <p className="text-xs text-[#9aa1ad] py-1">
                              自由活动 / 暂未排点
                            </p>
                          ) : (
                            <div className="space-y-1.5">
                              {day.stops.map((st, idx) => {
                                const p = placeById[st.placeId];
                                if (!p) return null;
                                const meta = CATEGORY_META[p.category];
                                const stayMins = getStopMinutes(st, p);
                                const nextSt = day.stops[idx + 1];
                                const seg = nextSt
                                  ? day.segments[`${st.id}__${nextSt.id}`]
                                  : null;

                                return (
                                  <React.Fragment key={st.id}>
                                    <div className="rounded-xl bg-surface-secondary p-3 flex items-start gap-2.5">
                                      <span
                                        className="w-5 h-5 rounded-full text-[11px] font-semibold text-white flex items-center justify-center shrink-0 mt-0.5"
                                        style={{ backgroundColor: day.color }}
                                      >
                                        {idx + 1}
                                      </span>
                                      <div className="min-w-0 flex-1">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          {st.timeSlot && (
                                            <span className="text-[11px] font-semibold text-accent-soft-foreground bg-accent/10 px-1.5 py-0.5 rounded-md">
                                              {st.timeSlot}
                                            </span>
                                          )}
                                          <span className="text-sm font-semibold text-[#16181d] break-words">
                                            {p.name}
                                          </span>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] text-[#5f6672]">
                                          <span className="inline-flex items-center gap-1">
                                            <CategoryIcon category={p.category} className="w-3 h-3" />
                                            {meta.label}
                                          </span>
                                          {stayMins > 0 && (
                                            <span className="inline-flex items-center gap-0.5">
                                              <Clock className="w-3 h-3" />
                                              约 {formatDuration(stayMins)}
                                            </span>
                                          )}
                                          {showCost &&
                                            p.cost > 0 &&
                                            p.category !== 'hotel' && (
                                              <span>¥{p.cost}/人</span>
                                            )}
                                        </div>
                                        {p.openingHours && (
                                          <p className="text-[11px] text-[#5f6672] mt-1">
                                            营业：{p.openingHours}
                                          </p>
                                        )}
                                        {st.stopMemo && (
                                          <p className="mt-1.5 text-[11.5px] text-[#363b45] bg-white rounded-lg px-2.5 py-1.5">
                                            {st.stopMemo}
                                          </p>
                                        )}
                                        {p.notes && (
                                          <p className="mt-1.5 text-[11.5px] text-[#5f6672] leading-relaxed whitespace-pre-wrap">
                                            {p.notes}
                                          </p>
                                        )}
                                      </div>
                                    </div>

                                    {seg && (
                                      <div className="flex items-center gap-1.5 pl-6 text-[11px] text-[#5f6672]">
                                        <TransportIcon
                                          mode={seg.mode}
                                          className="w-3 h-3 text-[#9aa1ad] shrink-0"
                                        />
                                        <span>
                                          {TRANSPORT_META[seg.mode].short} ·{' '}
                                          {formatDistance(seg.distanceMeters)} · 约{' '}
                                          {formatDuration(seg.durationMinutes)}
                                          {showCost && seg.cost > 0 ? ` · ¥${seg.cost}` : ''}
                                        </span>
                                        {seg.transportNote && (
                                          <span className="text-[#9aa1ad]">
                                            （{seg.transportNote}）
                                          </span>
                                        )}
                                      </div>
                                    )}
                                  </React.Fragment>
                                );
                              })}
                            </div>
                          )}

                          {day.dayNote && (
                            <div className="flex items-start gap-1.5 text-[11.5px] text-[#5f6672] bg-surface-secondary rounded-xl px-3 py-2">
                              <StickyNote className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#9aa1ad]" />
                              <span className="whitespace-pre-wrap">{day.dayNote}</span>
                            </div>
                          )}
                          {!!day.alternativeIds?.length && (
                            <p className="text-[11px] text-[#5f6672] bg-surface-secondary rounded-xl px-3 py-1.5">
                              当天备选：{alternativeNames(day, placeById)}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  <div className="text-center text-[11px] text-[#9aa1ad] pt-1">
                    由 TripMap 旅行攻略排程助手生成 · 祝旅途愉快！
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </Modal>

      {/* Dedicated Print-Only A4 Portal (rendered cleanly to body for 1:1 A4 printing / Save as PDF) */}
      {createPortal(
        <div id="tripmap-a4-print-root">
          {isLandscape && <style>{'@page { size: A4 landscape; margin: 0; }'}</style>}
          {a4Plan.pages.map((page) => (
            <A4SheetView
              key={`print-p-${page.pageNumber}`}
              {...sharedCardProps}
              page={page}
              showCutLines={showCutLines}
              journalLeftStyle={journalLeftStyle}
              showJournalLeftHeader={showJournalLeftHeader}
              paperSize={paperSize}
              singleSidedJournal={layout === 'journal-single'}
              forPrint
            />
          ))}
        </div>,
        document.body
      )}
    </>
  );
};
