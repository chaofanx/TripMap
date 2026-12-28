'use client';

import { Meter } from '@heroui/react';

export function RatioMeter({ label, percent, valueText, color, track = 'h-1.5 bg-slate-900/6', className = '', background }: {
  label: string;
  percent: number;
  valueText?: string;
  color: string;
  track?: string;
  className?: string;
  background?: string;
}) {
  return (
    <Meter aria-label={label} valueLabel={valueText ?? `${percent}%`}
      value={Math.max(0, Math.min(100, percent))} className={`gap-0 ${className}`}>
      <Meter.Track className={`rounded-full ${track}`} style={{ backgroundColor: background }}>
        <Meter.Fill className="rounded-full" style={{ backgroundColor: color }} />
      </Meter.Track>
    </Meter>
  );
}
