import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { SpeedInsights } from '@vercel/speed-insights/next';
import { Analytics } from '@vercel/analytics/next';
import { Providers } from '@/components/Providers';
import type { ThemePreference } from '@/hooks/useTheme';
import './globals.css';

export const metadata: Metadata = {
  title: 'TripMap · 旅行攻略地图排程助手',
  description: '面向中国大陆旅行的攻略地图排程 Web 应用',
  robots: { index: false, follow: false },
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: '16x16 32x32 48x48' },
      { url: '/tripmap.svg', type: 'image/svg+xml' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180' }],
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#eef3f9' },
    { media: '(prefers-color-scheme: dark)', color: '#0b111b' },
  ],
};

function parseThemeCookie(raw: string | undefined): ThemePreference {
  if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
  return 'system';
}

const SYSTEM_THEME_SCRIPT = `(() => {
  try {
    const match = document.cookie.match(/(?:^|;\\s*)tripmap-theme=(light|dark|system)/);
    const stored = localStorage.getItem('tripmap-theme');
    const pref = match ? match[1] : (stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system');
    const isDark = pref === 'dark' || (pref === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.classList.toggle('dark', isDark);
    document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
  } catch {}
})();`;

export default async function RootLayout({
  children,
}: {
  children: ReactNode;
}) {
  const cookieStore = await cookies();
  const initialTheme = parseThemeCookie(cookieStore.get('tripmap-theme')?.value);
  const initialIsDark = initialTheme === 'dark';

  return (
    <html
      lang="zh-CN"
      className={initialIsDark ? 'dark' : undefined}
      data-theme={initialTheme === 'system' ? undefined : initialTheme}
      suppressHydrationWarning
    >
      <head>
        <script
          // biome-ignore lint/security/noDangerouslySetInnerHtml: Static inline theme init script prevents flash of wrong theme
          dangerouslySetInnerHTML={{ __html: SYSTEM_THEME_SCRIPT }}
        />
      </head>
      <body className="bg-background text-foreground antialiased selection:bg-accent-soft selection:text-accent-soft-foreground">
        <Providers initialTheme={initialTheme}>{children}</Providers>
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
