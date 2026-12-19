import { Check, ChevronDown } from 'lucide-react';
import { Select } from 'radix-ui';
import { type ComponentProps, type ReactNode, useState } from 'react';
import { GlassPortal } from '@/lib/glass-portal';

type Value = string | number;

type GlassSelectProps = Omit<ComponentProps<typeof Select.Trigger>, 'value' | 'defaultValue' | 'onChange'> & {
  value?: Value;
  defaultValue?: Value;
  onValueChange?: (value: string) => void;
};

// Radix reserves the empty string for clearing a selection. Empty IDs are
// selectable in TripMap (e.g. “不关联”), so encode every option uniformly.
const encode = (value: Value) => `:${value}`;

export const menuStyle = 'glass-thick z-[2400] overflow-hidden rounded-xl border border-white/70 p-1 text-sm text-slate-800 shadow-lg';
export const rowStyle = 'flex min-h-9 items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 break-all outline-none data-highlighted:bg-sky-100 data-disabled:opacity-45 data-disabled:pointer-events-none [@media(pointer:coarse)]:min-h-11';

export function GlassOption({ value, disabled, children }: {
  value: Value;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <Select.Item value={encode(value)} disabled={disabled}
      className={`${rowStyle} cursor-pointer data-[state=checked]:font-semibold data-[state=checked]:text-sky-800`}>
      <Select.ItemText>{children}</Select.ItemText>
      <Select.ItemIndicator><Check size={16} /></Select.ItemIndicator>
    </Select.Item>
  );
}

export function GlassSelect({
  value, defaultValue = '', onValueChange, name, disabled, children, className, ...props
}: GlassSelectProps) {
  const [local, setLocal] = useState(defaultValue);
  const current = value ?? local;
  // A body portal would be inert behind a native modal dialog.
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);

  return (
    <Select.Root value={encode(current)} disabled={disabled} onValueChange={(encoded) => {
      const next = encoded.slice(1);
      if (value === undefined) setLocal(next);
      onValueChange?.(next);
    }}>
      {name && <input type="hidden" name={name} disabled={disabled} value={current} />}
      <Select.Trigger {...props} ref={(node) => { if (node) setDialog(node.closest('dialog')); }}
        className={`inline-flex min-w-0 cursor-pointer items-center justify-between gap-1.5 text-left disabled:cursor-default disabled:opacity-50 ${className ?? ''}`}>
        <span className="truncate"><Select.Value /></span>
        <Select.Icon className="shrink-0 opacity-70"><ChevronDown size={14} /></Select.Icon>
      </Select.Trigger>
      <GlassPortal container={dialog ?? undefined}>
        {(host) => (
          <Select.Portal container={host}>
            <Select.Content position="popper" sideOffset={5} collisionPadding={8}
              className={`${menuStyle} min-w-(--radix-select-trigger-width) max-w-[min(28rem,var(--radix-select-content-available-width))] max-h-[min(20rem,var(--radix-select-content-available-height))]`}>
              <Select.Viewport>{children}</Select.Viewport>
            </Select.Content>
          </Select.Portal>
        )}
      </GlassPortal>
    </Select.Root>
  );
}
