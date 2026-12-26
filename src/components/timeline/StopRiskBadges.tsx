import { AlertCircle } from 'lucide-react';
import type { PlaceItem } from '@/types/trip';
import type { ScheduleRisk } from '@/utils/scheduleGuard';

interface StopRiskBadgesProps {
  place: Pick<PlaceItem, 'bookingRequired' | 'bookingNote'>;
  risks: ScheduleRisk[];
}

export function StopRiskBadges({ place, risks }: StopRiskBadgesProps) {
  if (!place.bookingRequired && risks.length === 0) return null;

  return (
    <>
      {place.bookingRequired && (
        <div className="mt-1 inline-flex items-start gap-1 rounded-lg bg-danger-soft px-1.5 py-0.5 text-[11px] font-medium text-danger-soft-foreground max-w-full">
          <AlertCircle className="size-3 shrink-0 mt-[2px]" />
          <span className="line-clamp-2 break-words">
            {place.bookingNote || '需提前预约'}
          </span>
        </div>
      )}
      {risks.map((risk) => (
        <div
          key={risk.kind}
          className="mt-1 inline-flex items-start gap-1 rounded-lg bg-warning-soft px-1.5 py-0.5 text-[11px] font-medium text-warning-soft-foreground max-w-full"
        >
          <AlertCircle className="size-3 shrink-0 mt-[2px]" />
          <span className="line-clamp-2 break-words">{risk.message}</span>
        </div>
      ))}
    </>
  );
}
