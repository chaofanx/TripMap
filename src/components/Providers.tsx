'use client';

import { Toast } from '@heroui/react';
import type { ReactNode } from 'react';
import { ThemeProvider, type ThemePreference } from '@/hooks/useTheme';

export function Providers({
  children,
  initialTheme = 'system',
}: {
  children: ReactNode;
  initialTheme?: ThemePreference;
}) {
  return (
    <ThemeProvider initialPreference={initialTheme}>
      {children}
      <Toast.Provider placement="top" />
    </ThemeProvider>
  );
}
