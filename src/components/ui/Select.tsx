'use client';

import { ComboBox, Input, ListBox, Select } from '@heroui/react';
import { Children, useState, type ReactNode } from 'react';

type Value = string | number;

// An empty string is a selectable ID in TripMap, e.g. “不关联”.
const keyFor = (value: Value) => `:${value}`;

export function Option({ value, disabled, children }: {
  value: Value;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <ListBox.Item id={keyFor(value)} isDisabled={disabled} textValue={Children.toArray(children).join('')}>
      {children}
      <ListBox.ItemIndicator />
    </ListBox.Item>
  );
}

export function TripSelect({
  value, defaultValue = '', onValueChange, name, disabled, children, className, ...props
}: {
  value?: Value;
  defaultValue?: Value;
  onValueChange?: (value: string) => void;
  name?: string;
  disabled?: boolean;
  children: ReactNode;
  className?: string;
  'aria-label': string;
  id?: string;
  style?: React.CSSProperties;
}) {
  const [local, setLocal] = useState(defaultValue);
  const current = value ?? local;
  return (
    <Select {...props} className={className} value={keyFor(current)} isDisabled={disabled}
      onChange={(key) => {
        if (key == null) return;
        const next = String(key).slice(1);
        if (value === undefined) setLocal(next);
        onValueChange?.(next);
      }}>
      {name && <input type="hidden" name={name} disabled={disabled} value={current} />}
      <Select.Trigger className="min-w-0">
        <Select.Value className="truncate" />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover className="z-[2400] max-h-80">
        <ListBox>{children}</ListBox>
      </Select.Popover>
    </Select>
  );
}

export function StationComboBox({ value, options, onValueChange, label, placeholder, className }: {
  value: string;
  options: string[];
  onValueChange: (value: string) => void;
  label: string;
  placeholder?: string;
  className?: string;
}) {
  return (
    <ComboBox allowsCustomValue aria-label={label} inputValue={value} onInputChange={onValueChange} className={className}>
      <ComboBox.InputGroup>
        <Input placeholder={placeholder} />
        <ComboBox.Trigger />
      </ComboBox.InputGroup>
      <ComboBox.Popover className="z-[2400] max-h-64">
        <ListBox>
          {Array.from(new Set(options), (name) => (
            <ListBox.Item key={name} id={name} textValue={name}>{name}</ListBox.Item>
          ))}
        </ListBox>
      </ComboBox.Popover>
    </ComboBox>
  );
}
