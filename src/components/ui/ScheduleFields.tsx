import { Button, Calendar, DateField, DatePicker, I18nProvider, TimeField } from '@heroui/react';
import {
  getLocalTimeZone,
  parseDate,
  parseDateTime,
  parseTime,
  Time,
  toCalendarDateTime,
  today,
} from '@internationalized/date';
import { Clock } from 'lucide-react';
import { useState } from 'react';

interface ScheduleFieldProps {
  label: string;
  value?: string;
  onChange: (value: string) => void;
  className?: string;
}

interface TripDateFieldProps extends ScheduleFieldProps {
  min?: string;
}

interface TripDateTimeFieldProps extends ScheduleFieldProps {
  timeZone?: string;
}

// Incomplete itinerary data should remain editable, even when a provider sends a non-ISO value.
function readValue<T>(raw: string | undefined, parse: (s: string) => T) {
  if (!raw) return null;
  try {
    return parse(raw);
  } catch {
    return null;
  }
}

function ScheduleCalendar({ label }: { label: string }) {
  return (
    <Calendar aria-label={label}>
      <Calendar.Header>
        <Calendar.NavButton slot="previous" />
        <Calendar.Heading />
        <Calendar.NavButton slot="next" />
      </Calendar.Header>
      <Calendar.Grid>
        <Calendar.GridHeader>{day => <Calendar.HeaderCell>{day}</Calendar.HeaderCell>}</Calendar.GridHeader>
        <Calendar.GridBody>{day => <Calendar.Cell date={day} />}</Calendar.GridBody>
      </Calendar.Grid>
    </Calendar>
  );
}

export function TripDateField({ label, value, onChange, min, className }: TripDateFieldProps) {
  const [open, setOpen] = useState(false);
  const parsed = readValue(value, parseDate);
  const minDate = readValue(min, parseDate) ?? undefined;
  const todayDate = today(getLocalTimeZone());
  const canPickToday = !minDate || todayDate.compare(minDate) >= 0;

  return (
    <I18nProvider locale="zh-CN">
      <DatePicker
        aria-label={label}
        isOpen={open}
        onOpenChange={setOpen}
        minValue={minDate}
        className={`min-w-0 ${className ?? ''}`}
        value={parsed}
        onChange={day => onChange(day?.toString() ?? '')}
      >
        <DateField.Group className="w-full min-w-0">
          <DateField.InputContainer>
            <DateField.Input className="px-1.5 text-xs tabular-nums">
              {segment => <DateField.Segment segment={segment} className="px-px" />}
            </DateField.Input>
          </DateField.InputContainer>
          <DatePicker.Trigger className="size-7 shrink-0">
            <DatePicker.TriggerIndicator />
          </DatePicker.Trigger>
        </DateField.Group>
        <DatePicker.Popover className="z-[2600] rounded-2xl">
          <ScheduleCalendar label={label} />
          <div className="mt-2 flex items-center justify-between border-t border-slate-900/6 pt-2">
            <Button
              variant="ghost"
              size="sm"
              type="button"
              isDisabled={!value}
              className="h-7 px-2 text-xs text-[#5f6672]"
              onPress={() => {
                onChange('');
                setOpen(false);
              }}
            >
              清除
            </Button>
            <Button
              variant="ghost"
              size="sm"
              type="button"
              isDisabled={!canPickToday}
              className="h-7 px-2 text-xs font-semibold text-accent"
              onPress={() => {
                onChange(today(getLocalTimeZone()).toString());
                setOpen(false);
              }}
            >
              今天
            </Button>
          </div>
        </DatePicker.Popover>
      </DatePicker>
    </I18nProvider>
  );
}

export function TripDateTimeField({
  label,
  value,
  onChange,
  timeZone = 'Asia/Shanghai',
  className,
}: TripDateTimeFieldProps) {
  const [open, setOpen] = useState(false);
  const parsed = readValue(value, parseDateTime);
  const timeValue = parsed ? new Time(parsed.hour, parsed.minute) : null;

  return (
    <I18nProvider locale="zh-CN">
      <DatePicker
        aria-label={label}
        granularity="minute"
        hourCycle={24}
        isOpen={open}
        onOpenChange={setOpen}
        className={`min-w-0 ${className ?? ''}`}
        value={parsed}
        onChange={dt => onChange(dt ? dt.toString().slice(0, 16) : '')}
      >
        <DateField.Group className="w-full min-w-0">
          <DateField.InputContainer>
            <DateField.Input className="px-2 text-xs tabular-nums">
              {segment => <DateField.Segment segment={segment} className="px-px" />}
            </DateField.Input>
          </DateField.InputContainer>
          <DatePicker.Trigger className="size-7 shrink-0">
            <DatePicker.TriggerIndicator />
          </DatePicker.Trigger>
        </DateField.Group>
        <DatePicker.Popover className="z-[2600] rounded-2xl">
          <ScheduleCalendar label={label} />
          <div className="mt-2 flex items-center justify-between gap-2 border-t border-slate-900/6 pt-2">
            <span className="inline-flex items-center gap-1 text-xs text-[#5f6672]">
              <Clock className="size-3.5 text-[#9aa1ad]" />
              时间
            </span>
            <TimeField
              aria-label={`${label}时间`}
              hourCycle={24}
              granularity="minute"
              value={timeValue}
              onChange={next => {
                if (!next) return;
                const base = parsed ?? toCalendarDateTime(today(timeZone));
                onChange(base.set({ hour: next.hour, minute: next.minute }).toString().slice(0, 16));
              }}
              className="w-28"
            >
              <TimeField.Group className="h-8 w-full min-w-0">
                <TimeField.Input className="justify-center px-2 text-xs tabular-nums">
                  {segment => <TimeField.Segment segment={segment} />}
                </TimeField.Input>
              </TimeField.Group>
            </TimeField>
          </div>
          <div className="mt-2 flex items-center justify-between border-t border-slate-900/6 pt-2">
            <Button
              variant="ghost"
              size="sm"
              type="button"
              isDisabled={!value}
              className="h-7 px-2 text-xs text-[#5f6672]"
              onPress={() => {
                onChange('');
                setOpen(false);
              }}
            >
              清除
            </Button>
            <Button
              variant="ghost"
              size="sm"
              type="button"
              className="h-7 px-2 text-xs font-semibold text-accent"
              onPress={() => setOpen(false)}
            >
              完成
            </Button>
          </div>
        </DatePicker.Popover>
      </DatePicker>
    </I18nProvider>
  );
}

export function TripTimeField({ label, value, onChange, className }: ScheduleFieldProps) {
  return (
    <I18nProvider locale="zh-CN">
      <TimeField
        aria-label={label}
        hourCycle={24}
        granularity="minute"
        className={`min-w-0 ${className ?? ''}`}
        value={readValue(value, parseTime)}
        onChange={time => onChange(time?.toString().slice(0, 5) ?? '')}
      >
        <TimeField.Group className="w-full min-w-0">
          <TimeField.Input className="px-2 text-[length:inherit] tabular-nums">
            {segment => <TimeField.Segment segment={segment} />}
          </TimeField.Input>
        </TimeField.Group>
      </TimeField>
    </I18nProvider>
  );
}
