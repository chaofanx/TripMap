'use client';

import { ToggleButtonGroup } from '@heroui/react';
import type { ReactNode } from 'react';

interface ChoiceProps<T extends string> {
  label: string;
  value: T;
  onChange: (value: T) => void;
  children: ReactNode;
  className?: string;
  orientation?: 'horizontal' | 'vertical';
}

// Selection stays controlled so route changes and form resets update the buttons together.
export function ChoiceGroup<T extends string>({ label, value, onChange, children, className, orientation }: ChoiceProps<T>) {
  return (
    <ToggleButtonGroup
      aria-label={label}
      orientation={orientation}
      isDetached
      disallowEmptySelection
      selectionMode="single"
      selectedKeys={[value]}
      onSelectionChange={keys => {
        const [key] = keys;
        if (typeof key === 'string' && key !== value) onChange(key as T);
      }}
      className={className}
    >
      {children}
    </ToggleButtonGroup>
  );
}

export function Segments<T extends string>({ className = '', ...props }: ChoiceProps<T>) {
  return <ChoiceGroup {...props} className={`tm-segments ${className}`} />;
}
