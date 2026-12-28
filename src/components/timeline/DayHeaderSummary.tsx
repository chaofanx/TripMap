'use client';

import { BedDouble, SlidersHorizontal } from 'lucide-react';
import { Disclosure } from '@heroui/react';
import type { PlaceItem, TripDay } from '@/types/trip';
import {
  formatDateWithWeekday,
  formatHoursDecimal,
} from '@/utils/dayFormat';
import type { DayWeatherSummary } from '@/utils/scheduleGuard';
import { WeatherBadge } from '../WeatherBadge';

interface DayHeaderSummaryProps {
  day: TripDay;
  showColorDot?: boolean;
  visitMins: number;
  transitMins: number;
  dayCostPerPerson: number;
  weather?: DayWeatherSummary;
  toolsOpen?: boolean;
  toolsLabel?: string;
  showTitleAndHotel?: boolean;
  tonightHotel?: PlaceItem | null;
  onHotelPress?: (hotel: PlaceItem) => void;
  extraBadges?: React.ReactNode;
  className?: string;
}

export function DayHeaderSummary({
  day,
  showColorDot = false,
  visitMins,
  transitMins,
  dayCostPerPerson,
  weather,
  toolsOpen = false,
  toolsLabel = '当日设置与路线工具',
  showTitleAndHotel = true,
  tonightHotel,
  onHotelPress,
  extraBadges,
  className = 'px-5 pt-3.5 pb-2',
}: DayHeaderSummaryProps) {
  const totalHours = formatHoursDecimal(visitMins + transitMins);

  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-baseline gap-2 min-w-0">
          <h2 className="text-[21px] sm:text-[22px] font-semibold tracking-tight text-foreground shrink-0 flex items-center gap-2">
            {showColorDot && (
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: day.color }}
              />
            )}
            第 {day.dayNumber} 天
          </h2>
          <span className="text-sm sm:text-[15px] font-medium text-muted truncate">
            {formatDateWithWeekday(day.date)}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <WeatherBadge weather={weather} />
          <Disclosure.Trigger
            type="button"
            aria-label={toolsLabel}
            className={`size-8 sm:size-7 rounded-full flex items-center justify-center transition cursor-pointer ${
              toolsOpen
                ? 'bg-foreground text-background'
                : 'text-subtle hover:text-foreground hover:bg-surface-tertiary active:bg-surface-tertiary'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
          </Disclosure.Trigger>
        </div>
      </div>

      <p className="text-[13px] text-muted mt-1 tabular-nums flex flex-wrap items-center gap-x-1.5">
        <span>{day.stops.length} 个地点</span>
        <span className="text-subtle/70">·</span>
        <span>约 {totalHours} 小时</span>
        {transitMins > 0 && (
          <>
            <span className="text-subtle/70">·</span>
            <span>交通 {transitMins} 分钟</span>
          </>
        )}
        {dayCostPerPerson > 0 && (
          <>
            <span className="text-subtle/70">·</span>
            <span>
              <strong className="text-foreground font-semibold">
                ¥{dayCostPerPerson}
              </strong>
              /人
            </span>
          </>
        )}
      </p>

      {showTitleAndHotel && (day.title || tonightHotel || extraBadges) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
          {day.title && (
            <span title={day.title} className="truncate max-w-full">
              {day.title}
            </span>
          )}
          {tonightHotel &&
            (onHotelPress ? (
              <button
                type="button"
                onClick={() => onHotelPress(tonightHotel)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#8b5cf6]/10 text-[#6d28d9] dark:text-[#c4b5fd] text-[11px] font-medium max-w-full min-w-0 cursor-pointer"
              >
                <BedDouble className="w-3 h-3 shrink-0" />
                <span className="truncate">住 {tonightHotel.name}</span>
              </button>
            ) : (
              <span
                title={`住 ${tonightHotel.name}`}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#8b5cf6]/10 text-[#6d28d9] dark:text-[#c4b5fd] text-[11px] font-medium max-w-full min-w-0"
              >
                <BedDouble className="w-3 h-3 shrink-0" />
                <span className="truncate">住 {tonightHotel.name}</span>
              </span>
            ))}
          {extraBadges}
        </div>
      )}
    </div>
  );
}
