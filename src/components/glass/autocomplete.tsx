import { Popover } from 'radix-ui';
import { useId, useState } from 'react';
import { GlassPortal } from '@/lib/glass-portal';
import { menuStyle, rowStyle } from './select';

export function GlassAutocomplete({ value, options, onValueChange, label, placeholder, className }: {
  value: string;
  options: string[];
  onValueChange: (value: string) => void;
  label: string;
  placeholder: string;
  className: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const matches = options.includes(value) ? options : options.filter((option) => option.includes(value.trim()));
  const visible = open && matches.length > 0;

  function close() {
    setOpen(false);
    setActive(-1);
  }

  function choose(option: string) {
    onValueChange(option);
    close();
  }

  return (
    <Popover.Root open={visible} onOpenChange={(next) => { if (!next) close(); }}>
      <Popover.Anchor asChild>
        <input id={`${id}-input`} role="combobox" aria-label={label} aria-autocomplete="list" autoComplete="off"
          aria-expanded={visible} aria-controls={visible ? id : undefined}
          aria-activedescendant={visible && matches[active] ? `${id}-${active}` : undefined}
          value={value} placeholder={placeholder} className={className}
          onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onBlur={close}
          onChange={(event) => {
            onValueChange(event.target.value);
            setActive(-1);
            setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || !matches.length) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setOpen(true);
              const next = event.key === 'ArrowDown' ? (active + 1) % matches.length
                : active <= 0 ? matches.length - 1 : active - 1;
              setActive(next);
              requestAnimationFrame(() => document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: 'nearest' }));
            } else if (visible && event.key === 'Enter' && matches[active]) {
              event.preventDefault();
              choose(matches[active]);
            }
          }}
        />
      </Popover.Anchor>
      <GlassPortal>
        {(host) => (
          <Popover.Portal container={host}>
            <Popover.Content role="listbox" id={id} aria-label={label} sideOffset={5} collisionPadding={8}
              onOpenAutoFocus={(event) => event.preventDefault()}
              onCloseAutoFocus={(event) => event.preventDefault()}
              onInteractOutside={(event) => {
                if (event.target === document.getElementById(`${id}-input`)) event.preventDefault();
              }}
              className={`${menuStyle} w-(--radix-popover-trigger-width) max-h-[min(16rem,var(--radix-popover-content-available-height))] overflow-y-auto!`}>
              {matches.map((option, index) => (
                <button type="button" tabIndex={-1} key={option} id={`${id}-${index}`} role="option" aria-selected={active === index}
                  data-highlighted={active === index || undefined} className={`${rowStyle} w-full cursor-pointer text-left hover:bg-sky-100`}
                  onMouseDown={(event) => event.preventDefault()} onClick={() => choose(option)}>
                  {option}
                </button>
              ))}
            </Popover.Content>
          </Popover.Portal>
        )}
      </GlassPortal>
    </Popover.Root>
  );
}
