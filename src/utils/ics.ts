import type { TripBookingItem } from '../types/trip';
import { beijingTime } from './nextStop.ts';

const dayMs = 86_400_000;

function validDate(date: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0, 10) === date;
}

export function inferBookingRemindAt(visitDate?: string, note = ''): string {
  const advance = note.match(/提前\s*(\d+)\s*天/);
  if (!advance || !visitDate || !validDate(visitDate)) return '';
  const date = new Date(Date.parse(visitDate) - Number(advance[1]) * dayMs);
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() < 1) return '';
  const time = note.match(/(?<!\d)(早上?|上午|下午|晚上?)?\s*([01]?\d|2[0-3])(?:[:：]([0-5]\d)|点(?:([0-5]?\d)分?)?)/);
  let hour = Number(time?.[2] ?? 20);
  if (/晚|下午/.test(time?.[1] ?? '') && hour < 12) hour += 12;
  const minute = time?.[3] ?? time?.[4] ?? '00';
  return `${date.toISOString().slice(0, 10)}T${String(hour).padStart(2, '0')}:${minute.padStart(2, '0')}`;
}

function reminderMs(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(value) || !validDate(value.slice(0, 10))) return NaN;
  return Date.parse(`${value}:00+08:00`);
}

export function formatRemindCountdown(remindAt?: string, nowMs = Date.now()): string | null {
  if (!remindAt) return null;
  const time = reminderMs(remindAt);
  if (!Number.isFinite(time)) return null;
  if (time < nowMs) return '已过抢票时间';
  const days = (Date.parse(remindAt.slice(0, 10)) - Date.parse(beijingTime(nowMs).today)) / dayMs;
  const label = days === 0 ? '今天' : days === 1 ? '明天' : `${days}天后`;
  return `${label} ${remindAt.slice(11)} 抢票`;
}

function calendarText(text: string) {
  return text.replace(/\\/g, '\\\\').replace(/\r\n?|\n/g, '\\n').replace(/[,;]/g, '\\$&');
}

// RFC 5545 counts UTF-8 octets, including the continuation space.
function foldLine(line: string) {
  const encoder = new TextEncoder();
  let result = '';
  let bytes = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (bytes + size > 75) {
      result += '\r\n ';
      bytes = 1;
    }
    result += char;
    bytes += size;
  }
  return result;
}

function utcStamp(ms: number) {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

export function buildBookingIcs(booking: TripBookingItem, tripName: string): string {
  const start = reminderMs(booking.remindAt ?? '');
  if (!Number.isFinite(start)) throw new Error('请填写有效的抢票提醒时间');
  const summary = calendarText(`抢票 · ${booking.title} · ${tripName}`);
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//TripMap//Booking Reminder//ZH',
    'BEGIN:VEVENT',
    `UID:${calendarText(booking.id)}@tripmap`,
    `DTSTAMP:${utcStamp(Date.now())}`,
    `DTSTART:${utcStamp(start)}`,
    `SUMMARY:${summary}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'TRIGGER:-PT10M',
    `DESCRIPTION:${summary}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].map(foldLine).join('\r\n');
}

export function downloadBookingIcs(booking: TripBookingItem, tripName: string): void {
  const blob = new Blob([buildBookingIcs(booking, tripName)], { type: 'text/calendar;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `${booking.title}.ics`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
