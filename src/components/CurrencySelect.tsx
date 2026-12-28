'use client';

import { ListBox, Select } from '@heroui/react';
import { currencies, type Currency } from '@/types/currency';

const names = new Intl.DisplayNames('zh-CN', { type: 'currency' });

export function CurrencySelect({ label, value, onChange, disabled, compact = false }: {
  label: string;
  value: Currency;
  onChange: (currency: Currency) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  return (
    <Select
      className={compact ? 'shrink-0 text-xs' : 'w-36 shrink-0 text-xs'}
      aria-label={label}
      value={value}
      isDisabled={disabled}
      onChange={key => {
        if (key == null) return;
        onChange(String(key) as Currency);
      }}
    >
      <Select.Trigger className={compact ? 'min-w-[4.5rem] ps-2 pe-7 text-xs font-semibold border-0 bg-transparent shadow-none rounded-xl hover:bg-slate-900/[0.04] data-[hovered=true]:bg-slate-900/[0.04] data-[open=true]:bg-slate-900/[0.06] data-[focus-visible=true]:bg-slate-900/[0.04]' : 'min-w-0'}>
        <Select.Value className={compact ? 'whitespace-nowrap' : 'truncate'}>
          {() => (compact ? value : `${value} ${names.of(value)}`)}
        </Select.Value>
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover className="z-[2400] max-h-80 min-w-44">
        <ListBox>
          {currencies.map(code => {
            const text = `${code} ${names.of(code)}`;
            return (
              <ListBox.Item key={code} id={code} textValue={text}>
                {text}
                <ListBox.ItemIndicator />
              </ListBox.Item>
            );
          })}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}
