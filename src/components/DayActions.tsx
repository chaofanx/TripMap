'use client';

import { Button, Popover } from '@heroui/react';
import { Plus, Trash2 } from 'lucide-react';
import type { ReactElement } from 'react';
import type { TripPlan } from '@/types/trip';

interface DayActionProps {
  onConfirm: () => void;
  dayNumber: number;
}

function DayActionPopover({
  action, dayNumber, onConfirm, children,
}: DayActionProps & { action: 'add' | 'delete'; children: ReactElement }) {
  const adding = action === 'add';
  return (
    <Popover>
      {children}
      <Popover.Content placement={adding ? 'bottom' : 'top'} className="z-[2400] rounded-2xl">
        <Popover.Arrow />
        <Popover.Dialog className="w-52 p-3">
          <Popover.Heading className="text-sm font-semibold">
            {adding ? `确定增加第 ${dayNumber} 天？` : `确定删除第 ${dayNumber} 天的行程？`}
          </Popover.Heading>
          <div className="mt-3 flex justify-end gap-2">
            <Button slot="close" variant="secondary" size="sm" type="button">
              取消
            </Button>
            <Button
              slot="close"
              variant={adding ? 'primary' : 'danger'}
              size="sm"
              type="button"
              onPress={onConfirm}
            >
              {adding ? '确认增加' : '确认删除'}
            </Button>
          </div>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}

export function AddDayButton({
  trip, onConfirm, showLabel = false,
}: { trip: TripPlan; onConfirm: () => void; showLabel?: boolean }) {
  return (
    <DayActionPopover key={trip.id} action="add" dayNumber={trip.days.length + 1} onConfirm={onConfirm}>
      {showLabel ? (
        <Button variant="ghost" size="sm" type="button" className="ml-auto rounded-full">
          增加一天
        </Button>
      ) : (
        <Button
          isIconOnly
          variant="ghost"
          type="button"
          aria-label="增加一天"
          className="size-[38px] shrink-0 rounded-xl bg-surface-secondary text-muted hover:bg-surface-tertiary hover:text-foreground active:bg-surface-tertiary"
        >
          <Plus className="w-4 h-4"><title>增加一天</title></Plus>
        </Button>
      )}
    </DayActionPopover>
  );
}

export function DeleteDayButton({ dayNumber, onConfirm }: DayActionProps) {
  return (
    <DayActionPopover action="delete" dayNumber={dayNumber} onConfirm={onConfirm}>
      <Button
        variant="danger-soft"
        size="sm"
        type="button"
        className="h-7 px-2.5 text-[11px] rounded-full gap-1"
      >
        <Trash2 className="w-3 h-3" /> 删除当天
      </Button>
    </DayActionPopover>
  );
}
