import { Button, Checkbox, toast } from '@heroui/react';
import { Modal } from '@/components/ui/Modal';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toPng } from 'html-to-image';
import { alternativeNames, bookingPlaces } from '../utils/alternatives';
import {
  AlertCircle,
  BedDouble,
  Check,
  Columns2,
  Copy,
  Download,
  Globe,
  Image as ImageIcon,
  LayoutGrid,
  Loader2,
  Luggage,
  Printer,
  RotateCcw,
  Scissors,
  Smartphone,
  Upload,
  X,
} from 'lucide-react';
import {
  getStopMinutes,
  getTransportEmoji,
  isTrainTransport,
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
  A4_TOP_H,
  A4_WIDTH_PX,
  buildA4PrintablePages,
  type A4SheetPage,
  type CardSizeOverride,
  type DayCardData,
  type DayCardStopEntry,
  type ExportDetailMode,
  type OverviewCardData,
  type PrintableCard,
  type PrintColorTheme,
} from '../utils/exportLayout';
import {
  downloadTripJson,
  readTripFile,
} from '../utils/tripFiles';
import { TripSharePanel } from './TripSharePanel';

interface ExportItineraryModalProps {
  isOpen: boolean;
  trip: TripPlan;
  existingTripIds?: Set<string>;
  shareActive?: boolean;
  onShareActiveChange?: (tripId: string, active: boolean) => void;
  onClose: () => void;
  onImportTripJson: (imported: TripPlan[]) => void;
}

type ExportViewMode = 'a4' | 'long' | 'share';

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
    `${tm.emoji} ${tm.short}`,
    formatDistance(seg.distanceMeters),
    `约${formatDuration(seg.durationMinutes)}`,
  ];
  if (showCost && seg.cost > 0) {
    parts.push(`¥${seg.cost}`);
  }
  const base = parts.join(' · ');
  if (detailMode === 'full' && seg.transportNote?.trim()) {
    return `${base}（${seg.transportNote.trim()}）`;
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
  colorTheme,
  showMemoBox,
  showCost,
  card,
}) => {
  const isEco = colorTheme === 'eco';
  const isWide = card.span === 'wide';
  const partSuffix =
    card.totalParts > 1 ? ` (${card.partIndex + 1}/${card.totalParts})` : '';

  const renderFlights = () => {
    if (!trip.outboundFlight && !trip.returnFlight) return null;
    const rows = [
      { tag: '去程', f: trip.outboundFlight },
      { tag: '返程', f: trip.returnFlight },
    ].filter((item) => Boolean(item.f));

    const allTrain = rows.every((r) => isTrainTransport(r.f));
    const allFlight = rows.every((r) => !isTrainTransport(r.f));
    const heading = allTrain
      ? '🚄 往返火车'
      : allFlight
      ? '✈️ 往返航班'
      : '✈️🚄 往返大交通';

    return (
      <div className="space-y-1">
        <div className="text-[10px] font-extrabold text-sky-900 flex items-center gap-1">
          <span>{heading}</span>
          <span className="text-slate-400 font-normal">
            {trip.departureCity || '出发地'} ⇄ {citiesLabel}
          </span>
        </div>
        <div className="space-y-1">
          {rows.map(({ tag, f }) => {
            if (!f) return null;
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
                      className={`px-1.5 py-0.2 rounded text-white font-bold text-[9px] shrink-0 ${
                        isTrain ? 'bg-violet-700' : 'bg-sky-700'
                      }`}
                    >
                      {tag}
                    </span>
                    <span className="font-extrabold text-slate-900 truncate">
                      {getTransportEmoji(f)} {f.flightNo}
                    </span>
                    {f.airline && (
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
                    <strong className="font-extrabold">
                      {f.depTime || '--:--'}
                    </strong>{' '}
                    {f.depAirport}
                    {f.depTerminal ? (isTrain ? `(${f.depTerminal})` : f.depTerminal) : ''}
                  </span>
                  <span
                    className={`font-bold px-1 shrink-0 ${
                      isTrain ? 'text-violet-600' : 'text-sky-600'
                    }`}
                  >
                    →
                  </span>
                  <span className="truncate text-right">
                    <strong className="font-extrabold">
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
      <div className="text-[10px] font-extrabold text-slate-700">
        📅 每日速览（共 {trip.days.length} 天）
      </div>
      <div className="space-y-0.5">
        {trip.days.map((d) => (
          <div
            key={d.id}
            className="flex items-center gap-1.5 text-[10px] leading-snug text-slate-700"
          >
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: d.color }}
            />
            <span className="font-bold text-slate-900 shrink-0">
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
          <div className="text-[10px] font-extrabold text-amber-900 flex items-center gap-1">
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
              <span className="font-bold text-amber-950">• {p.name}：</span>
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
    <div
      className={`h-full w-full rounded-xl bg-white border flex flex-col overflow-hidden ${
        isEco ? 'border-slate-300' : 'border-slate-300'
      }`}
    >
      {/* Header */}
      {card.showHeaderMeta ? (
        <div
          className={`px-3 py-2 shrink-0 ${
            isEco
              ? 'bg-slate-50 border-b border-slate-200 border-l-4 border-l-slate-800 text-slate-900'
              : 'bg-slate-900 text-white'
          }`}
        >
          <div className="flex items-center justify-between text-[9px] font-bold tracking-wider uppercase">
            <span className={isEco ? 'text-orange-600' : 'text-orange-300'}>
              TRIPMAP · 行程总览{partSuffix}
            </span>
            <span className={isEco ? 'text-slate-500' : 'text-slate-300'}>
              {citiesLabel} · {trip.days.length}天
            </span>
          </div>
          <div className="text-[13px] font-extrabold leading-tight truncate mt-0.5">
            {trip.name}
          </div>
          <div
            className={`flex flex-wrap items-center gap-x-2.5 gap-y-0.5 mt-1 text-[9.5px] ${
              isEco ? 'text-slate-600' : 'text-slate-200'
            }`}
          >
            {trip.departureCity && <span>🛫 {trip.departureCity}出发</span>}
            {trip.startDate && <span>📅 {trip.startDate}</span>}
            <span>👥 {trip.travelersCount}人</span>
            {showCost && (
              <span>
                💰 人均¥{totalSummary.perPerson}（共¥{totalSummary.total}）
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
          <span className="text-[11px] font-extrabold">
            行程总览 · 行前预约清单（续{partSuffix}）
          </span>
          <span className="text-[9px] opacity-80 truncate max-w-[140px]">
            {trip.name}
          </span>
        </div>
      )}

      {/* Body */}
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
        ) : isWide ? (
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
  const isEco = colorTheme === 'eco';
  const firstIncoming = entries[0]?.incomingSegment;

  return (
    <div className="space-y-1">
      {incomingLabel && firstIncoming && (
        <div
          className="text-[9.5px] text-slate-500 pb-0.5 mb-0.5 border-b border-dashed flex items-center gap-1 leading-tight"
          style={{ borderColor: `${dayColor}66` }}
        >
          <span className="font-bold" style={{ color: dayColor }}>
            ↳ {incomingLabel}：
          </span>
          <span className="truncate">
            {renderSegmentSummary(firstIncoming, detailMode, showCost)}
          </span>
        </div>
      )}

      {entries.map((entry, idx) => {
        const { stop, place, orderNumber, outgoingSegment } = entry;
        const meta = CATEGORY_META[place.category];
        const durMins = getStopMinutes(stop, place);
        const hasNextInSameCol = idx < entries.length - 1;

        return (
          <React.Fragment key={stop.id}>
            <div className="flex items-start gap-1.5">
              <span
                className="w-[17px] h-[17px] rounded-full text-[9.5px] font-extrabold flex items-center justify-center shrink-0 mt-[1px]"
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
                    <span className="text-[9.5px] font-bold px-1 py-0 rounded bg-slate-100 text-slate-700 border border-slate-200/80">
                      {stop.timeSlot}
                    </span>
                  )}
                  <span className="text-[11px] font-bold text-slate-900 break-words">
                    {meta.emoji} {place.name}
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

                {detailMode === 'full' ? (
                  <>
                    {place.openingHours?.trim() && (
                      <div className="text-[9.5px] text-slate-500 leading-[1.3] mt-0.5">
                        🕒 {place.openingHours.trim()}
                      </div>
                    )}
                    {stop.stopMemo?.trim() && (
                      <div className="text-[9.5px] text-violet-900 bg-violet-50/70 border border-violet-200/60 rounded px-1.5 py-0.5 mt-0.5 leading-[1.3] break-words">
                        🤖 {stop.stopMemo.trim()}
                      </div>
                    )}
                    {place.notes?.trim() && (
                      <div className="text-[9.5px] text-slate-600 bg-slate-50 border border-slate-200/60 rounded px-1.5 py-0.5 mt-0.5 leading-[1.3] break-words">
                        💡 {place.notes.trim()}
                      </div>
                    )}
                  </>
                ) : (
                  place.bookingRequired &&
                  place.bookingNote?.trim() && (
                    <div className="text-[9px] text-amber-800 leading-[1.25] mt-0.5 truncate">
                      ⚠ {place.bookingNote.trim()}
                    </div>
                  )
                )}
              </div>
            </div>

            {hasNextInSameCol && outgoingSegment && (
              <div className="pl-[8px] py-[1px]">
                <div
                  className="border-l-[1.5px] border-dashed pl-2.5 py-[1px] text-[9.5px] text-slate-500 leading-[1.25] break-words"
                  style={{ borderColor: `${dayColor}99` }}
                >
                  {renderSegmentSummary(outgoingSegment, detailMode, showCost)}
                </div>
              </div>
            )}
          </React.Fragment>
        );
      })}

      {dayNote && dayNote.trim() && (
        <div className="mt-1.5 pt-1 border-t border-slate-200/80 text-[9.5px] text-slate-700 leading-[1.3] break-words">
          <span className="whitespace-pre-line">{dayNote}</span>
        </div>
      )}
    </div>
  );
};

const DayCardView: React.FC<
  CardRenderSharedProps & { card: DayCardData }
> = ({ detailMode, colorTheme, showMemoBox, showCost, card }) => {
  const { day, stayHotel, visitMinutes, transitMinutes } = card;
  const isEco = colorTheme === 'eco';
  const isWide = card.span === 'wide';
  const isFirstPart = card.partIndex === 0;
  const partLabel =
    card.totalParts > 1 ? ` (${card.partIndex + 1}/${card.totalParts})` : '';
  const wl = assessDayWorkload(visitMinutes, transitMinutes, day.stops.length);

  return (
    <div
      className="h-full w-full rounded-xl bg-white border flex flex-col overflow-hidden"
      style={{
        borderColor: isEco ? `${day.color}55` : '#cbd5e1',
      }}
    >
      {/* Day Card Header */}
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
          <div className="flex items-center gap-1.5 text-[9.5px] font-extrabold leading-tight">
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
          <div className="text-[12px] font-extrabold leading-snug truncate">
            {day.title || `第 ${day.dayNumber} 天`}
          </div>
        </div>

        {isFirstPart && (
          <div
            className={`text-right shrink-0 px-2 py-0.5 rounded-lg text-[9px] leading-tight ${
              isEco
                ? 'bg-white/90 border border-slate-200/90 text-slate-700'
                : 'bg-black/20 text-white'
            }`}
          >
            <div className="font-bold">
              {wl.emoji} {wl.badge}
            </div>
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
              <BedDouble className="w-3 h-3 text-violet-600 shrink-0" />
              <span className="font-bold shrink-0">当晚住：</span>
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

      {/* Stops Body */}
      <div className="flex-1 min-h-0 px-3 py-2 overflow-hidden">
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
                incomingLabel={card.partIndex > 0 ? '接上卡' : null}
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
              incomingLabel={card.partIndex > 0 ? '接上卡' : null}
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

const A4SheetView: React.FC<
  CardRenderSharedProps & {
    page: A4SheetPage;
    showCutLines: boolean;
    sheetRef?: (el: HTMLDivElement | null) => void;
    forPrint?: boolean;
  }
> = ({
  page,
  showCutLines,
  sheetRef,
  forPrint = false,
  ...cardSharedProps
}) => {
  const cellPadding = showCutLines ? 20 : 12;
  const [topRow, bottomRow] = page.rows;
  const topNeedsVertCut = topRow.kind === 'pair';
  const bottomNeedsVertCut = bottomRow !== null && bottomRow.kind === 'pair';

  const renderCard = (card: PrintableCard) =>
    card.kind === 'overview' ? (
      <OverviewCardView {...cardSharedProps} card={card} />
    ) : (
      <DayCardView {...cardSharedProps} card={card} />
    );

  const renderRow = (row: A4SheetPage['rows'][number], heightPx: number) => {
    if (!row) {
      return (
        <div
          style={{ width: A4_WIDTH_PX, height: heightPx }}
          className="box-border"
        />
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
      style={{ width: A4_WIDTH_PX, height: A4_HEIGHT_PX }}
      className={`relative bg-white shrink-0 box-border overflow-hidden select-none ${
        forPrint
          ? 'tripmap-a4-print-page'
          : 'shadow-lg border border-slate-300/90'
      }`}
    >
      {/* 2 Rows filling exact 794x1123 A4 portrait canvas */}
      <div className="flex flex-col w-full h-full">
        {renderRow(topRow, A4_TOP_H)}
        {renderRow(bottomRow, A4_BOT_H)}
      </div>

      {/* Cut lines & safe-margin registration guides */}
      {showCutLines && (
        <div className="pointer-events-none absolute inset-0">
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

          {/* Vertical center cut line for TOP row (only when it has 2 quarter cards) */}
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

          {/* Vertical center cut line for BOTTOM row (only when it has 2 quarter cards) */}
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

          {/* Subtle corner registration marks at 12px from edges */}
          <div className="absolute top-2.5 left-2.5 w-2.5 h-2.5 border-t border-l border-slate-300" />
          <div className="absolute top-2.5 right-2.5 w-2.5 h-2.5 border-t border-r border-slate-300" />
          <div className="absolute bottom-2.5 left-2.5 w-2.5 h-2.5 border-b border-l border-slate-300" />
          <div className="absolute bottom-2.5 right-2.5 w-2.5 h-2.5 border-b border-r border-slate-300" />
        </div>
      )}

      {/* Discreet page footer tucked into bottom safe margin */}
      <div className="pointer-events-none absolute bottom-1 right-5 text-[8.5px] text-slate-400">
        TripMap · A4 便携行程卡 · 第 {page.pageNumber}/{page.totalPages} 页
      </div>
    </div>
  );
};

export const ExportItineraryModal: React.FC<ExportItineraryModalProps> = ({
  isOpen,
  trip,
  existingTripIds,
  shareActive = false,
  onShareActiveChange,
  onClose,
  onImportTripJson,
}) => {
  const posterRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<(HTMLDivElement | null)[]>([]);

  const [viewMode, setViewMode] = useState<ExportViewMode>('a4');
  const [detailMode, setDetailMode] = useState<ExportDetailMode>('full');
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

  // Cleanup print class on unmount or afterprint
  useEffect(() => {
    const handleAfterPrint = () => {
      document.body.classList.remove('tripmap-printing-a4');
    };
    window.addEventListener('afterprint', handleAfterPrint);
    return () => {
      window.removeEventListener('afterprint', handleAfterPrint);
      document.body.classList.remove('tripmap-printing-a4');
    };
  }, []);

  const placeById = useMemo(
    () => Object.fromEntries(trip.places.map((p) => [p.id, p])),
    [trip.places]
  );

  const bookingAlerts = useMemo(() => bookingPlaces(trip), [trip]);

  // Compute total per-person cost
  const totalSummary = useMemo(() => {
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
  }, [trip, placeById]);

  const citiesLabel = useMemo(
    () => formatTripCitiesLabel(getTripCities(trip)),
    [trip]
  );

  const a4Plan = useMemo(
    () =>
      buildA4PrintablePages(trip, placeById, bookingAlerts, {
        detailMode,
        showCutLines,
        showMemoBox,
        showCost,
        sizeOverrides,
      }),
    [
      trip,
      placeById,
      bookingAlerts,
      detailMode,
      showCutLines,
      showMemoBox,
      showCost,
      sizeOverrides,
    ]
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
        width: A4_WIDTH_PX,
        height: A4_HEIGHT_PX,
        backgroundColor: '#ffffff',
      });
      const suffix =
        a4Plan.pages.length > 1 ? `_P${pageIdx + 1}` : '';
      triggerDownload(dataUrl, `${safeTripName}_A4行程卡${suffix}.png`);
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
          width: A4_WIDTH_PX,
          height: A4_HEIGHT_PX,
          backgroundColor: '#ffffff',
        });
        const suffix = a4Plan.pages.length > 1 ? `_P${i + 1}` : '';
        triggerDownload(dataUrl, `${safeTripName}_A4行程卡${suffix}.png`);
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
    // Allow browser a frame to paint portal before invoking print dialog
    requestAnimationFrame(() => {
      window.print();
    });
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
        backgroundColor: '#F8FAFC',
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
    await navigator.clipboard.writeText(markdownText);
    setCopiedMd(true);
    setTimeout(() => setCopiedMd(false), 2200);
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
      onImportTripJson(imported);
      onClose();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : 'JSON 文件格式不正确');
    }
  };

  const sharedCardProps: CardRenderSharedProps = {
    trip,
    citiesLabel,
    totalSummary,
    detailMode,
    colorTheme,
    showMemoBox,
    showCost,
  };

  return (
    <>
      <Modal
        title="导出行程"
        onDismiss={() => { if (!exportingImg) onClose(); }}
        className="rounded-3xl w-full max-w-5xl overflow-hidden flex flex-col max-h-[94vh]"
      >
          {/* Top Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 px-5 py-3.5 bg-white/40 border-b border-slate-900/[0.08] shrink-0">
            <div className="flex items-center gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">导出便携行程单</h2>
                <p className="text-[11px] text-slate-500">
                  A4 四等分裁切卡方便打印随身带，或切至手机长图存相册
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
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <ImageIcon className="w-4 h-4" />
                    )}
                    {exportingImg
                      ? exportStatus || '生成中...'
                      : a4Plan.pages.length > 1
                      ? `下载 A4 高清图 (${a4Plan.pages.length}张 PNG)`
                      : '下载 A4 高清图 (PNG)'}
                  </Button>

                  <Button variant="ghost" size="sm"
                    type="button"
                    onPress={handlePrintA4}
                    className="px-3.5 py-2 text-xs font-semibold bg-white/65 hover:bg-white/95 text-slate-800 flex items-center gap-1.5 min-w-0"
                    aria-label="直接调用系统打印或另存为精确 A4 分页 PDF"
                  >
                    <Printer className="w-4 h-4 text-slate-600" />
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
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ImageIcon className="w-4 h-4" />
                  )}
                  {exportingImg ? exportStatus || '生成中...' : '下载完整高清长图 (PNG)'}
                </Button>
              ) : null}

              <Button variant="ghost" size="sm"
                type="button"
                onPress={handleCopyMarkdown}
                className="px-3 py-2 text-xs font-semibold bg-white/55 hover:bg-white/85 text-slate-800 flex items-center gap-1.5 min-w-0"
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
                className="px-2.5 py-2 text-xs font-medium bg-white/45 hover:bg-white/80 text-slate-700 flex items-center gap-1 min-w-0"
                aria-label="备份工程文件"
              >
                <Download className="w-3.5 h-3.5" /> JSON
              </Button>

              <label
                className="px-2.5 py-2 rounded-xl text-xs font-medium bg-white/45 hover:bg-white/80 border border-white/70 text-slate-700 flex items-center gap-1 cursor-pointer transition"
                title="导入他人分享的 JSON 行程"
              >
                <Upload className="w-3.5 h-3.5" /> 导入
                <input
                  type="file"
                  accept=".json"
                  onChange={handleImportJsonFile}
                  className="hidden"
                />
              </label>

              <Button variant="ghost" isIconOnly size="sm"
                type="button"
                onPress={onClose}
                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-white/60 ml-0.5 min-w-0"
                aria-label="关闭导出弹窗"
              >
                <X className="w-4 h-4" />
              </Button>
            </div>
          </div>

          {/* Mode & Print Options Toolbar */}
          <div className="bg-white/30 border-b border-slate-900/[0.06] px-5 py-2.5 space-y-2 shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {/* View Mode Tabs */}
              <div className="inline-flex rounded-xl bg-white/55 p-0.5 border border-white/75">
                <Button variant="ghost" size="sm"
                  type="button"
                  onPress={() => setViewMode('a4')}
                  className={`h-7 px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                    viewMode === 'a4'
                      ? 'bg-slate-900 text-white shadow-2xs hover:bg-slate-800'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/65'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  A4 四分格打印卡
                  <span
                    className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                      viewMode === 'a4'
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {a4Plan.pages.length}页
                  </span>
                </Button>
                <Button variant="ghost" size="sm"
                  type="button"
                  onPress={() => setViewMode('long')}
                  className={`h-7 px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                    viewMode === 'long'
                      ? 'bg-slate-900 text-white shadow-2xs hover:bg-slate-800'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/65'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  手机高清长图
                </Button>
                <Button variant="ghost" size="sm"
                  type="button"
                  onPress={() => setViewMode('share')}
                  className={`h-7 px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                    viewMode === 'share'
                      ? 'bg-slate-900 text-white shadow-2xs hover:bg-slate-800'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/65'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5" />
                  公开分享
                  {shareActive && (
                    <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                  )}
                </Button>
              </div>

              {/* Options Controls */}
              {viewMode !== 'share' && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {viewMode === 'a4' && (
                  <>
                    {/* Detail Mode */}
                    <div className="inline-flex rounded-lg bg-slate-100 p-0.5 border border-slate-200">
                      <Button variant="ghost" size="sm"
                        type="button"
                        onPress={() => setDetailMode('full')}
                        className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                          detailMode === 'full'
                            ? 'bg-white text-slate-900 shadow-2xs'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        完整信息
                      </Button>
                      <Button variant="ghost" size="sm"
                        type="button"
                        onPress={() => setDetailMode('compact')}
                        className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                          detailMode === 'compact'
                            ? 'bg-white text-slate-900 shadow-2xs'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        精简版
                      </Button>
                    </div>

                    {/* Color Theme */}
                    <div className="inline-flex rounded-lg bg-slate-100 p-0.5 border border-slate-200">
                      <Button variant="ghost" size="sm"
                        type="button"
                        onPress={() => setColorTheme('eco')}
                        className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                          colorTheme === 'eco'
                            ? 'bg-white text-slate-900 shadow-2xs'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        省墨浅色
                      </Button>
                      <Button variant="ghost" size="sm"
                        type="button"
                        onPress={() => setColorTheme('vivid')}
                        className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                          colorTheme === 'vivid'
                            ? 'bg-white text-slate-900 shadow-2xs'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        彩色标题
                      </Button>
                    </div>

                    <Checkbox className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-medium text-slate-700 cursor-pointer select-none"
                      isSelected={showCutLines}
                      onChange={selected => setShowCutLines(selected)}
                    >
                      <Checkbox.Content>
                        <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                        <Scissors className="w-3 h-3 text-slate-500" />
                      裁切线与白边
                      </Checkbox.Content>
                    </Checkbox>

                    <Checkbox className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-medium text-slate-700 cursor-pointer select-none"
                      isSelected={showMemoBox}
                      onChange={selected => setShowMemoBox(selected)}
                    >
                      <Checkbox.Content>
                        <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                        手写备忘区
                      </Checkbox.Content>
                    </Checkbox>
                  </>
                )}

                <Checkbox className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-medium text-slate-700 cursor-pointer select-none"
                  isSelected={showCost}
                  onChange={selected => setShowCost(selected)}
                >
                  <Checkbox.Content>
                    <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                    显示费用
                  </Checkbox.Content>
                </Checkbox>
              </div>
              )}
            </div>

            {/* Per-card 1/4 vs Wide horizontal toggle bar */}
            {viewMode === 'a4' && (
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
                          ? 'bg-indigo-50 border-indigo-300 text-indigo-900'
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
                      <span className="font-bold">{ctrl.label}</span>
                      <span
                        className={`text-[10px] px-1 rounded ${
                          isWide
                            ? 'bg-indigo-600 text-white font-semibold'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {isWide ? '横2格' : '1/4格'}
                      </span>
                      {ctrl.partCount > 1 && (
                        <span className="text-[10px] text-amber-700 font-bold">
                          ×{ctrl.partCount}卡
                        </span>
                      )}
                      {isManual && (
                        <span className="text-[9px] text-indigo-600">手</span>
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

          {/* Scrollable Preview Area */}
          <div className="flex-1 overflow-auto p-5 max-sm:pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] bg-slate-200/70">
            {viewMode === 'share' ? (
              <TripSharePanel
                tripId={trip.id}
                onShareActiveChange={onShareActiveChange}
              />
            ) : viewMode === 'a4' ? (
              <div className="flex flex-col items-center gap-6 min-w-fit">
                {a4Plan.pages.map((page, idx) => (
                  <div
                    key={page.pageNumber}
                    className="flex flex-col items-center gap-2"
                  >
                    <div className="w-[794px] flex items-center justify-between text-xs text-slate-600 px-1">
                      <span className="font-bold text-slate-700">
                        📄 A4 第 {page.pageNumber} / {page.totalPages} 页（竖版 210×297mm · 300DPI）
                      </span>
                      <Button variant="ghost" size="sm"
                        type="button"
                        onPress={() => handleDownloadSingleA4Page(idx)}
                        isDisabled={exportingImg}
                        className="px-2.5 py-1 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 flex items-center gap-1 min-w-0"
                      >
                        <Download className="w-3 h-3" />
                        仅下载第 {page.pageNumber} 页 PNG
                      </Button>
                    </div>

                    <A4SheetView
                      {...sharedCardProps}
                      page={page}
                      showCutLines={showCutLines}
                      sheetRef={(el) => {
                        pageRefs.current[idx] = el;
                      }}
                    />
                  </div>
                ))}
              </div>
            ) : (
              /* Fixed Full-Height Mobile Long-Image Poster */
              <div className="flex justify-center items-start">
                <div
                  ref={posterRef}
                  className="w-[640px] shrink-0 self-start h-fit bg-slate-50 rounded-3xl p-7 space-y-5 border border-slate-200 shadow-sm"
                >
                  {/* Poster Hero */}
                  <div className="bg-gradient-to-br from-slate-900 via-slate-800 to-orange-950 text-white rounded-2xl p-6 space-y-3">
                    <div className="flex items-center justify-between text-xs text-orange-300 font-bold tracking-wider uppercase">
                      <span>TRIPMAP · 旅行路书</span>
                      <span>
                        {citiesLabel} · {trip.days.length}天行程
                      </span>
                    </div>
                    <h1 className="text-2xl font-extrabold leading-snug">
                      {trip.name}
                    </h1>
                    <div className="flex flex-wrap gap-3 pt-1 text-xs text-slate-200">
                      {trip.departureCity && (
                        <span>🛫 {trip.departureCity}出发</span>
                      )}
                      {trip.startDate && <span>📅 出发：{trip.startDate}</span>}
                      <span>👥 人数：{trip.travelersCount} 人</span>
                      {showCost && (
                        <span>
                          💰 预估开销：人均 ¥{totalSummary.perPerson}（总计 ¥
                          {totalSummary.total}）
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Round-Trip Big Transport Schedule Card */}
                  {(trip.outboundFlight || trip.returnFlight) && (
                    <div className="bg-sky-50 border border-sky-200 rounded-2xl p-4 space-y-2.5">
                      <div className="text-xs font-extrabold text-sky-950">
                        {[trip.outboundFlight, trip.returnFlight]
                          .filter(Boolean)
                          .every((x) => isTrainTransport(x))
                          ? '🚄 往返火车时刻'
                          : [trip.outboundFlight, trip.returnFlight]
                              .filter(Boolean)
                              .every((x) => !isTrainTransport(x))
                          ? '✈️ 往返航班时刻'
                          : '✈️🚄 往返大交通时刻'}
                        （{trip.departureCity || '出发地'} ⇄ {citiesLabel}）
                      </div>
                      <div className="space-y-2">
                        {[
                          { tag: '去程', f: trip.outboundFlight },
                          { tag: '返程', f: trip.returnFlight },
                        ].map(({ tag, f }) => {
                          if (!f) return null;
                          const isTrain = isTrainTransport(f);
                          return (
                            <div
                              key={tag}
                              className={`bg-white rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs ${
                                isTrain
                                  ? 'border-violet-200/80'
                                  : 'border-sky-200/80'
                              }`}
                            >
                              <div className="flex items-center gap-2 shrink-0">
                                <span
                                  className={`px-2 py-0.5 rounded-md text-white font-bold text-[10px] ${
                                    isTrain ? 'bg-violet-600' : 'bg-sky-600'
                                  }`}
                                >
                                  {tag}
                                </span>
                                <div>
                                  <div className="font-extrabold text-slate-900">
                                    {getTransportEmoji(f)} {f.flightNo} ·{' '}
                                    {f.airline}
                                  </div>
                                  <div className="text-[10px] text-slate-500">
                                    {f.date}
                                    {isTrain && f.seatInfo
                                      ? ` · ${f.seatInfo}`
                                      : ''}
                                    {showCost && f.cost
                                      ? ` · ¥${f.cost}/人`
                                      : ''}
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-3 text-right">
                                <div>
                                  <div className="text-sm font-black text-slate-900">
                                    {f.depTime || '--:--'}
                                  </div>
                                  <div className="text-[10px] text-slate-500">
                                    {f.depAirport}
                                    {f.depTerminal
                                      ? isTrain
                                        ? `(${f.depTerminal})`
                                        : f.depTerminal
                                      : ''}
                                  </div>
                                </div>
                                <span
                                  className={`font-bold ${
                                    isTrain ? 'text-violet-500' : 'text-sky-500'
                                  }`}
                                >
                                  →
                                </span>
                                <div>
                                  <div className="text-sm font-black text-slate-900">
                                    {f.arrTime || '--:--'}
                                    {f.arriveDayDiff && f.arriveDayDiff > 0 ? (
                                      <sup className="text-[9px] text-violet-600 ml-0.5">
                                        +{f.arriveDayDiff}天
                                      </sup>
                                    ) : null}
                                  </div>
                                  <div className="text-[10px] text-slate-500">
                                    {f.arrAirport}
                                    {!isTrain ? f.arrTerminal || '' : ''}
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Advance Booking Checklist */}
                  {bookingAlerts.length > 0 && (
                    <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-2">
                      <div className="text-xs font-extrabold text-amber-900 flex items-center gap-1.5">
                        <AlertCircle className="w-4 h-4 text-orange-600" />
                        行前必看 · 预约抢票与订房提醒
                      </div>
                      <div className="space-y-1.5">
                        {bookingAlerts.map((p) => (
                          <div
                            key={p.id}
                            className="text-xs text-amber-900 flex items-start gap-2"
                          >
                            <span className="font-bold shrink-0">
                              • {p.name}：
                            </span>
                            <span className="text-amber-800">
                              {p.bookingNote || '需提前预约'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Day-by-Day Cards */}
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
                        className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs"
                      >
                        <div
                          className="px-5 py-3 text-white flex items-center justify-between"
                          style={{ backgroundColor: day.color }}
                        >
                          <div>
                            <div className="text-xs font-bold opacity-90">
                              DAY {day.dayNumber}{' '}
                              {day.date ? `· ${day.date}` : ''}
                            </div>
                            <div className="text-base font-extrabold">
                              {day.title}
                            </div>
                          </div>
                          <div className="text-right text-xs bg-black/20 px-2.5 py-1 rounded-xl">
                            <div className="font-bold">
                              {wl.emoji} {wl.badge}
                            </div>
                            <div className="text-[10px] opacity-90">
                              玩{formatDuration(visitM)} + 路
                              {formatDuration(transM)}
                            </div>
                          </div>
                        </div>

                        {(stayHotel || day.luggageNote) && (
                          <div className="px-5 py-2.5 bg-violet-50/70 border-b border-slate-100 text-xs space-y-1">
                            {stayHotel && (
                              <div className="flex items-center gap-1.5 text-violet-950 font-semibold">
                                <BedDouble className="w-3.5 h-3.5 text-violet-600 shrink-0" />
                                <span>当晚住宿：{stayHotel.name}</span>
                                {stayHotel.address && (
                                  <span className="text-slate-500 font-normal">
                                    （{stayHotel.address}）
                                  </span>
                                )}
                              </div>
                            )}
                            {day.luggageNote && (
                              <div className="flex items-center gap-1.5 text-slate-700">
                                <Luggage className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                <span>行李安排：{day.luggageNote}</span>
                              </div>
                            )}
                          </div>
                        )}

                        <div className="p-5 space-y-2">
                          {day.stops.length === 0 ? (
                            <div className="text-xs text-slate-400 italic">
                              自由活动 / 暂未排点
                            </div>
                          ) : (
                            day.stops.map((st, idx) => {
                              const p = placeById[st.placeId];
                              if (!p) return null;
                              const meta = CATEGORY_META[p.category];
                              const nextSt = day.stops[idx + 1];
                              const seg = nextSt
                                ? day.segments[`${st.id}__${nextSt.id}`]
                                : null;

                              return (
                                <React.Fragment key={st.id}>
                                  <div className="flex items-start gap-3">
                                    <span
                                      className="w-6 h-6 rounded-full text-white text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5"
                                      style={{ backgroundColor: day.color }}
                                    >
                                      {idx + 1}
                                    </span>
                                    <div className="flex-1">
                                      <div className="flex flex-wrap items-center gap-2">
                                        {st.timeSlot && (
                                          <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                                            {st.timeSlot}
                                          </span>
                                        )}
                                        <span className="text-sm font-bold text-slate-900">
                                          {meta.emoji} {p.name}
                                        </span>
                                        {getStopMinutes(st, p) > 0 && (
                                          <span className="text-xs text-slate-500">
                                            · 玩{' '}
                                            {formatDuration(
                                              getStopMinutes(st, p)
                                            )}
                                          </span>
                                        )}
                                        {showCost &&
                                          p.cost > 0 &&
                                          p.category !== 'hotel' && (
                                            <span className="text-xs text-emerald-700 font-semibold">
                                              · ¥{p.cost}/人
                                            </span>
                                          )}
                                      </div>
                                      {p.openingHours && (
                                        <div className="text-[11px] text-slate-500 mt-0.5">
                                          🕒 {p.openingHours}
                                        </div>
                                      )}
                                      {st.stopMemo && (
                                        <div className="text-xs text-violet-800 mt-1 bg-violet-50 px-2.5 py-1 rounded-lg">
                                          🤖 {st.stopMemo}
                                        </div>
                                      )}
                                      {p.notes && (
                                        <div className="text-xs text-slate-600 mt-1 bg-slate-50 px-2.5 py-1.5 rounded-lg">
                                          💡 {p.notes}
                                        </div>
                                      )}
                                    </div>
                                  </div>

                                  {seg && (
                                    <div className="pl-3 py-1">
                                      <div
                                        className="border-l-2 border-dashed pl-4 py-1 text-xs text-slate-500 flex flex-wrap items-center gap-2"
                                        style={{ borderColor: day.color }}
                                      >
                                        <span className="font-semibold text-slate-700">
                                          {TRANSPORT_META[seg.mode].emoji}{' '}
                                          {TRANSPORT_META[seg.mode].short}
                                        </span>
                                        <span>
                                          {formatDistance(seg.distanceMeters)}
                                        </span>
                                        <span>
                                          · 约{' '}
                                          {formatDuration(seg.durationMinutes)}
                                        </span>
                                        {showCost && seg.cost > 0 && (
                                          <span>· ¥{seg.cost}</span>
                                        )}
                                        {seg.transportNote && (
                                          <span className="text-slate-600">
                                            （{seg.transportNote}）
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  )}
                                </React.Fragment>
                              );
                            })
                          )}

                          {day.dayNote && (
                            <div className="mt-3 pt-2.5 border-t border-slate-100 text-xs text-slate-600">
                              📌 今日备忘：{day.dayNote}
                            </div>
                          )}
                          {!!day.alternativeIds?.length && (
                            <div className="mt-2 border-t border-slate-100 pt-2 text-xs text-slate-600">
                              当天备选 · {alternativeNames(day, placeById)}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  <div className="text-center text-[11px] text-slate-400 pt-1">
                    由 TripMap 旅行攻略排程助手生成 · 祝旅途愉快！
                  </div>
                </div>
              </div>
            )}
          </div>
      </Modal>

      {/* Dedicated Print-Only A4 Portal (rendered cleanly to body for 1:1 A4 printing / Save as PDF) */}
      {createPortal(
        <div id="tripmap-a4-print-root">
          {a4Plan.pages.map((page) => (
            <A4SheetView
              key={`print-p-${page.pageNumber}`}
              {...sharedCardProps}
              page={page}
              showCutLines={showCutLines}
              forPrint
            />
          ))}
        </div>,
        document.body
      )}
    </>
  );
};
