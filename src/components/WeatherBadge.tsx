import type { DayWeatherSummary } from '../utils/scheduleGuard';

export function WeatherBadge({ weather }: { weather?: DayWeatherSummary }) {
  if (!weather) return null;
  const { dayWeather, nightWeather, nightTemp, dayTemp } = weather;
  const conditions = dayWeather + nightWeather;
  const alert = /雨|雪|雷|大风|台风|沙尘/.test(conditions);
  const icon = /雪/.test(conditions) ? '❄️' : /雨|雷/.test(conditions) ? '🌦️' : /风/.test(conditions) ? '💨' : dayWeather === '晴' ? '☀️' : '☁️';
  return (
    <span title={`白天${dayWeather} · 夜间${nightWeather}`}
      className={`shrink-0 rounded-full border border-white/70 px-2 py-1 text-[11px] font-medium backdrop-blur-md ${alert
        ? 'bg-amber-100/70 text-amber-900' : 'bg-white/55 text-accent-soft-foreground'}`}>
      {icon} {dayWeather} {nightTemp && dayTemp && `${nightTemp}~${dayTemp}°`}
    </span>
  );
}
