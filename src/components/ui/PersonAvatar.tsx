'use client';

import { Avatar } from '@heroui/react';

export function PersonAvatar({ name, src, color, className }: {
  name: string;
  src?: string | null;
  color?: string;
  className: string;
}) {
  return (
    <Avatar aria-hidden="true" className={`shrink-0 font-semibold ${className}`}>
      {src && <Avatar.Image src={src} alt="" className="rounded-[inherit] border border-black/10" />}
      <Avatar.Fallback className="rounded-[inherit] text-[length:inherit] text-white"
        style={{ backgroundColor: color ?? 'var(--accent)' }}>
        {Array.from(name.trim())[0]?.toUpperCase() || '?'}
      </Avatar.Fallback>
    </Avatar>
  );
}
