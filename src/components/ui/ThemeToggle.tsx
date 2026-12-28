'use client';

import { Button, ToggleButton } from '@heroui/react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { useTheme, type ThemePreference } from '@/hooks/useTheme';
import { Segments } from './ChoiceGroup';

const THEME_OPTIONS: Array<{
  id: ThemePreference;
  label: string;
  icon: typeof Monitor;
}> = [
  { id: 'system', label: '跟随系统', icon: Monitor },
  { id: 'light', label: '浅色', icon: Sun },
  { id: 'dark', label: '深色', icon: Moon },
];

export function ThemeToggle({
  variant = 'icon',
  className = '',
}: {
  variant?: 'icon' | 'segmented';
  className?: string;
}) {
  const { preference, resolvedTheme, setPreference, cyclePreference } = useTheme();

  if (variant === 'segmented') {
    return (
      <Segments
        label="外观主题"
        value={preference}
        onChange={setPreference}
        className={`grid w-full grid-cols-3 gap-1 ${className}`}
      >
        {THEME_OPTIONS.map(({ id, label, icon: Icon }) => (
          <ToggleButton key={id} id={id} className="w-full h-8 px-2 text-xs">
            <Icon className="size-3.5 shrink-0" />
            <span>{label}</span>
          </ToggleButton>
        ))}
      </Segments>
    );
  }

  const label =
    preference === 'system'
      ? `主题：跟随系统（当前${resolvedTheme === 'dark' ? '深色' : '浅色'}），点击切换`
      : preference === 'dark'
        ? '主题：深色，点击切换为跟随系统'
        : '主题：浅色，点击切换为深色';
  const Icon =
    preference === 'system' ? Monitor : preference === 'dark' ? Moon : Sun;

  return (
    <Button
      variant="ghost"
      isIconOnly
      size="sm"
      type="button"
      onPress={cyclePreference}
      aria-label={label}
      className={`size-[34px] rounded-full text-muted hover:text-foreground min-w-0 shrink-0 ${className}`}
    >
      <Icon className="size-4" />
    </Button>
  );
}
