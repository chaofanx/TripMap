import { Cloud, CloudSunRain, Snowflake, Sun, Wind } from 'lucide-react';
import type { DayWeatherSummary } from '../utils/scheduleGuard';

export function WeatherBadge({ weather }: { weather?: DayWeatherSummary }) {
  if (!weather) return null;
  const { dayWeather, nightWeather, dayTemp } = weather;
  const conditions = dayWeather + nightWeather;
  const alert = /雨|雪|雷|大风|台风|沙尘/.test(conditions);
  const Icon = /雪/.test(conditions)
    ? Snowflake
    : /雨|雷/.test(conditions)
      ? CloudSunRain
      : /风/.test(conditions)
        ? Wind
        : dayWeather === '晴'
          ? Sun
          : Cloud;
  return (
    <span
      title={`白天${dayWeather} · 夜间${nightWeather}`}
      className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums ${
        alert
          ? 'bg-warning-soft text-warning-soft-foreground'
          : 'bg-surface-secondary text-ink-secondary'
      }`}
    >
      <Icon className="size-3.5 shrink-0" />
      {dayTemp ? `${dayTemp}° ` : ''}
      {dayWeather}
    </span>
  );
}
