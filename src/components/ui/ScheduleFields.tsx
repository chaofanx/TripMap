import { Calendar, DateField, DatePicker, I18nProvider, TimeField } from '@heroui/react';
import { parseDate, parseTime } from '@internationalized/date';

interface ScheduleFieldProps {
  label: string;
  value?: string;
  onChange: (value: string) => void;
  className?: string;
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

export function TripDateField({ label, value, onChange, className }: ScheduleFieldProps) {
  return (
    <I18nProvider locale="zh-CN">
      <DatePicker aria-label={label} className={`min-w-0 ${className ?? ''}`}
        value={readValue(value, parseDate)} onChange={day => onChange(day?.toString() ?? '')}>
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
        </DatePicker.Popover>
      </DatePicker>
    </I18nProvider>
  );
}

export function TripTimeField({ label, value, onChange, className }: ScheduleFieldProps) {
  return (
    <TimeField aria-label={label} hourCycle={24} granularity="minute" className={`min-w-0 ${className ?? ''}`}
      value={readValue(value, parseTime)} onChange={time => onChange(time?.toString().slice(0, 5) ?? '')}>
      <TimeField.Group className="w-full">
        <TimeField.Input className="px-2 text-[length:inherit] tabular-nums">
          {segment => <TimeField.Segment segment={segment} />}
        </TimeField.Input>
      </TimeField.Group>
    </TimeField>
  );
}
