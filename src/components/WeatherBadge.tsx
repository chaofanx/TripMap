import type { DayWeatherSummary } from '../utils/scheduleGuard';

export function WeatherBadge({ weather }: { weather?: DayWeatherSummary }) {
  if (!weather) return null;
  const { dayWeather, nightWeather, nightTemp, dayTemp } = weather;
  const conditions = dayWeather + nightWeather;
  const alert = /雨|雪|雷|大风|台风|沙尘/.test(conditions);
  const icon = /雪/.test(conditions)
    ? '❄️'
    : /雨|雷/.test(conditions)
      ? '🌦️'
      : /风/.test(conditions)
        ? '💨'
        : dayWeather === '晴'
          ? '☀️'
          : '☁️';
  return (
    <span
      title={`白天${dayWeather} · 夜间${nightWeather}`}
      className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums ${
        alert
          ? 'bg-amber-100/80 text-amber-900'
          : 'bg-[#fff4ec] text-[#c2410c]'
      }`}
    >
      {icon} {dayTemp ? `${dayTemp}° ` : ''}
      {dayWeather}
    </span>
  );
}
