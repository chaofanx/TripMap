'use client';

import { ScrollShadow, Tabs, ToggleButton, ToggleButtonGroup } from '@heroui/react';
import type { ReactNode } from 'react';
import type { TripDay } from '@/types/trip';
import { formatShortMD } from '@/utils/dayFormat';

interface DaySelection {
  days: TripDay[];
  focusedDayId: string;
  onChange: (dayId: string) => void;
  mobile?: boolean;
}

interface DayTabsProps extends DaySelection {
  shared?: boolean;
  todayId?: string;
  headerExtra?: ReactNode;
  children: ReactNode;
  className?: string;
  headerClassName: string;
  panelClassName: string;
}

// Reveal external selections without shifting the page or stealing keyboard focus.
function revealDay(item: HTMLElement | null) {
  const scroller = item?.closest<HTMLElement>('[data-slot="scroll-shadow"]');
  if (!item || !scroller || scroller.scrollWidth <= scroller.clientWidth) return;
  const bounds = scroller.getBoundingClientRect();
  const rect = item.getBoundingClientRect();
  if (rect.left < bounds.left + 20) scroller.scrollLeft += rect.left - bounds.left - 20;
  else if (rect.right > bounds.right - 20) scroller.scrollLeft += rect.right - bounds.right + 20;
}

export function DayTabs({
  days, focusedDayId, onChange, mobile, shared, todayId, headerExtra, children,
  className, headerClassName, panelClassName,
}: DayTabsProps) {
  const showAll = shared || days.length !== 1;
  const selected = showAll ? focusedDayId : days[0].id;

  const tabClass = shared
    ? mobile
      ? 'h-auto rounded-full px-3 py-1.5 text-xs border border-(--glass-border) bg-(--card-bg) text-ink-secondary data-[selected=true]:border-foreground'
      : 'h-auto rounded-xl px-2.5 py-1 text-xs text-muted hover:bg-foreground/5'
    : 'h-[38px] rounded-xl px-2.5 text-[13px] bg-surface-secondary text-foreground hover:bg-surface-tertiary data-[selected=true]:shadow-xs';
  const base = `w-auto shrink-0 gap-1.5 whitespace-nowrap font-semibold tabular-nums opacity-100 data-[selected=true]:bg-foreground data-[selected=true]:text-background ${tabClass}`;

  return (
    // Rebuild the keyboard focus order when a newly selected tab joins the collection.
    <Tabs key={days.length} selectedKey={selected} onSelectionChange={key => onChange(String(key))} className={className}>
      <Tabs.ListContainer
        className="flex-1 min-w-0 bg-transparent rounded-none"
        render={props => (
          <div className={headerClassName}>
            <div {...props} />
            {headerExtra}
          </div>
        )}
      >
        <Tabs.List aria-label="按天筛选行程" className={`items-center p-0 ${shared ? 'gap-1.5' : 'gap-2'}`}>
          {showAll && (
            <Tabs.Tab id="all" ref={selected === 'all' ? revealDay : undefined} className={base}>
              全部{shared && mobile ? ` (${days.length}天)` : ''}
            </Tabs.Tab>
          )}
          {days.map(day => {
            const date = todayId === day.id ? '今天' : formatShortMD(day.date);
            return (
              <Tabs.Tab key={day.id} id={day.id} ref={selected === day.id ? revealDay : undefined}
                className={`${base} ${!shared && !mobile ? 'flex-1 min-w-[86px]' : ''}`}>
                <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: day.color || '#1977DA' }} />
                <span>D{day.dayNumber}</span>
                {!shared && date && (
                  <span className={`text-xs font-medium ${selected === day.id ? 'text-white/80' : 'text-subtle'}`}>
                    {date}
                  </span>
                )}
              </Tabs.Tab>
            );
          })}
        </Tabs.List>
      </Tabs.ListContainer>
      <Tabs.Panel key={selected} id={selected} className={`mt-0 p-0 ${panelClassName}`}>
        {children}
      </Tabs.Panel>
    </Tabs>
  );
}

export function MapDayFilter({ days, focusedDayId, onChange, mobile }: DaySelection) {
  const all = focusedDayId === 'all';
  const selected = !mobile && all ? [] : [focusedDayId];
  return (
    <ScrollShadow orientation="horizontal" hideScrollBar size={20} className="min-w-0">
      <ToggleButtonGroup
        aria-label="按天筛选地图行程"
        isDetached
        selectionMode="single"
        disallowEmptySelection={mobile}
        selectedKeys={selected}
        onSelectionChange={keys => onChange(String([...keys][0] ?? 'all'))}
        className="flex w-max gap-1.5"
      >
        {mobile && (
          <ToggleButton
            id="all"
            ref={all ? revealDay : undefined}
            variant="ghost"
            className="h-7 rounded-xl px-2.5 text-[11px] font-semibold bg-surface-secondary data-[selected=true]:bg-foreground data-[selected=true]:text-background"
          >
            全部
          </ToggleButton>
        )}
        {days.map(day => {
          const active = focusedDayId === day.id;
          return (
            <ToggleButton
              key={day.id}
              id={day.id}
              ref={active ? revealDay : undefined}
              variant="ghost"
              className={`gap-1.5 px-2.5 font-semibold tabular-nums ${mobile
                ? 'h-9 rounded-xl bg-surface-secondary text-[11px] text-foreground data-[selected=true]:bg-foreground data-[selected=true]:text-background'
                : 'h-7 rounded-[9px] text-xs text-muted hover:bg-surface-secondary data-[selected=true]:bg-surface-secondary data-[selected=true]:text-foreground'
              } ${!all && !active ? 'opacity-70' : ''}`}
            >
              <span className={`shrink-0 rounded-full ${mobile ? 'size-2' : 'w-3.5 h-1'}`} style={{ backgroundColor: day.color }} />
              D{day.dayNumber}
              {mobile && <span className="opacity-70 text-[10px]">({day.stops.length})</span>}
            </ToggleButton>
          );
        })}
      </ToggleButtonGroup>
    </ScrollShadow>
  );
}
