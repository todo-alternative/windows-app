// Dates and times as text.

import { toJsDate, addDays, localDate } from '@todo-alternative/store';

const dayMonth = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const dayMonthYear = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const longDay = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
const timeOfDay = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

// 'Today', 'Tomorrow', 'Yesterday', or e.g. 'Thu, Dec 3'.
export function formatDate(date, today) {
  if (date === today) return 'Today';
  if (date === addDays(today, 1)) return 'Tomorrow';
  if (date === addDays(today, -1)) return 'Yesterday';
  return (date.slice(0, 4) === today.slice(0, 4) ? dayMonth : dayMonthYear).format(toJsDate(date));
}

// An instant as a day and a time, in this device's zone: 'Today, 3:00 PM',
// 'Thu, Dec 3, 9:00 AM'.
export function formatDateTime(ms, today) {
  return `${formatDate(localDate(ms), today)}, ${timeOfDay.format(new Date(ms))}`;
}

// An instant as the value of an <input type="datetime-local">, and back.
// Both are in this device's zone, to the minute.
export function toLocalInput(ms) {
  const d = new Date(ms);
  const p2 = (n) => String(n).padStart(2, '0');
  return `${localDate(ms)}T${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

export function fromLocalInput(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!m) return null;
  const d = new Date(2000, 0, 1);
  d.setFullYear(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  d.setHours(Number(m[4]), Number(m[5]), 0, 0);
  return d.getTime();
}

// The short names of the days of the week, Sunday first, as repeat rules
// number them: ['Sun', 'Mon', ...].
const weekdayName = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
export const WEEKDAYS = Array.from({ length: 7 }, (_, i) => weekdayName.format(new Date(2023, 0, 1 + i))); // 1 Jan 2023 was a Sunday

const UNIT = { day: ['Daily', 'day'], week: ['Weekly', 'week'], month: ['Monthly', 'month'], year: ['Yearly', 'year'] };

// A repeat rule (store-js repeat.js) as text: 'Daily', 'Weekdays',
// 'Every 2 weeks', 'Weekly on Mon, Thu', 'Every 3 months'.
export function formatRepeat(rule) {
  const { every, interval, weekdays } = rule;
  if (every === 'week' && interval === 1 && weekdays?.join() === '1,2,3,4,5') return 'Weekdays';
  const [often, unit] = UNIT[every];
  const base = interval === 1 ? often : `Every ${interval} ${unit}s`;
  return weekdays ? `${base} on ${weekdays.map((d) => WEEKDAYS[d]).join(', ')}` : base;
}

// e.g. 'Thursday, November 19'
export function formatLongDate(date) {
  return longDay.format(toJsDate(date));
}

// How long ago an instant was: 'just now', '8 hours ago', 'yesterday', or a date.
export function formatAgo(ms, now) {
  const minutes = Math.floor((now - ms) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return relative.format(-minutes, 'minute');
  if (minutes < 24 * 60) return relative.format(-Math.floor(minutes / 60), 'hour');
  const days = Math.floor(minutes / (24 * 60));
  if (days < 7) return relative.format(-days, 'day');
  const d = new Date(ms);
  return `on ${(d.getFullYear() === new Date(now).getFullYear() ? dayMonth : dayMonthYear).format(d)}`;
}
