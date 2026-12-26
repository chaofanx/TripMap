import { TIME_SLOT_RANGE } from '@/utils/dayFormat';

interface StopTimeDisplayProps {
  timeSlot?: string;
  compactDuration?: string;
  className?: string;
}

export function StopTimeDisplay({
  timeSlot = '',
  compactDuration,
  className = '',
}: StopTimeDisplayProps) {
  const slotRange = timeSlot.match(TIME_SLOT_RANGE);

  return (
    <div className={`tabular-nums leading-tight ${className}`}>
      {slotRange ? (
        <>
          <span className="block text-[13px] font-semibold text-foreground">
            {slotRange[1]}
          </span>
          <span className="block text-xs text-muted">{slotRange[2]}</span>
        </>
      ) : (
        <span
          className={`block text-[13px] font-semibold break-words line-clamp-2 ${
            timeSlot ? 'text-foreground' : 'text-subtle/70'
          }`}
        >
          {timeSlot || '--:--'}
        </span>
      )}
      {compactDuration && (
        <span className="block text-[11px] text-subtle mt-0.5">
          {compactDuration}
        </span>
      )}
    </div>
  );
}
