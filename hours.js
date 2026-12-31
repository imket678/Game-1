// Turns an OpenStreetMap opening_hours string into "what are the hours on this day?"
import { EXTRA_HOURS } from './extra-hours.js';
import OpeningHours from './vendor/opening_hours.mjs';

export const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const HOUR = 3600e3;

export const startOfDay = (d, offset = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset);

export const dateKey = (d) =>
  [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');

export const formatTime = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

const place = (shop) => ({
  lat: shop.lat ?? 0,
  lon: shop.lon ?? 0,
  address: { country_code: shop.country, state: shop.state },
});

const cache = new Map();
function parse(hours, shop) {
  const key = JSON.stringify([hours, shop.lat, shop.lon, shop.country, shop.state]);
  if (!cache.has(key)) {
    let parsed = null;
    try { parsed = new OpeningHours(hours, place(shop)); } catch { /* not valid opening_hours syntax */ }
    cache.set(key, parsed);
  }
  return cache.get(key);
}

/** Built-in hours, if they are what this shop is showing. */
export const extraFor = (shop) => (shop.custom || shop.hours ? null : EXTRA_HOURS[shop.id] ?? null);

/** The hours to use: the user's own if they entered any, else OpenStreetMap's, else built-in ones. */
export const activeHours = (shop) => shop.custom || shop.hours || extraFor(shop)?.hours || null;

/** Name of the public holiday on that day, or null. */
export function holidayOn(shop, day) {
  if (!shop.country) return null;
  try {
    const noon = new Date(startOfDay(day).getTime() + 12 * HOUR);
    const ph = parse('PH', shop);
    return ph?.getState(noon) ? ph.getComment(noon) || 'Public holiday' : null;
  } catch { return null; }
}

/**
 * Hours for one calendar day.
 * kind: 'none' (no data) | 'unreadable' | 'closed' | 'allday' | 'open'
 * spans: [{ from, to, uncertain }], belonging to that day even if they run past midnight
 */
export function hoursOn(shop, day) {
  const text = activeHours(shop);
  if (!text) return { kind: 'none', spans: [] };
  const oh = parse(text, shop);
  if (!oh) return { kind: 'unreadable', spans: [] };

  const start = startOfDay(day);
  const end = startOfDay(day, 1);
  const spans = [];
  for (const [from, to, uncertain] of oh.getOpenIntervals(startOfDay(day, -1), startOfDay(day, 2))) {
    if (to <= start || from >= end) continue;
    if (from <= start && to >= end) return { kind: 'allday', spans: [{ from: start, to: end, uncertain }] };
    // A short overlap from the day before is that day's late closing, not today's hours.
    if (from < start && to - start < 6 * HOUR) continue;
    if (from < start) spans.push({ from: start, to, uncertain });
    // Back-to-back 24-hour days arrive as one long interval, so cut those at midnight.
    else spans.push({ from, to: to - from > 24 * HOUR ? end : to, uncertain });
  }
  return { kind: spans.length ? 'open' : 'closed', spans };
}

/** Is it open right now, and when does that change? open is null when we can't tell. */
export function statusAt(shop, now) {
  const text = activeHours(shop);
  const oh = text && parse(text, shop);
  if (!oh || oh.getUnknown(now)) return { open: null, change: null };
  return { open: oh.getState(now), change: oh.getNextChange(now) ?? null };
}

/**
 * Why the usual weekly hours can't be trusted on that day, or null.
 * Listings describe a normal week. They almost never include one-off changes such as
 * closing early on New Year's Eve, so days on or next to a public holiday are suspect.
 */
export function specialDay(shop, day) {
  if (!activeHours(shop)) return null;
  const holiday = holidayOn(shop, day);
  if (holiday) return /\bPH\b/.test(activeHours(shop)) ? null : holiday;
  const monthDay = dateKey(day).slice(5);
  if (monthDay === '12-24') return 'Christmas Eve';
  if (monthDay === '12-31') return 'New Year’s Eve';
  if (monthDay >= '12-24' || monthDay <= '01-02') return 'Christmas and New Year period';
  const next = holidayOn(shop, startOfDay(day, 1));
  if (next) return `Day before ${next}`;
  const previous = holidayOn(shop, startOfDay(day, -1));
  return previous ? `Day after ${previous}` : null;
}

/** True if the listing has no confirmation date, or was last confirmed over a year ago. */
export function isStale(shop, now) {
  const confirmed = new Date(shop.confirmed ?? NaN);
  return !(now - confirmed < 366 * 24 * HOUR);
}

/** [[["09:00","17:00"]], [], ...] for Mo..Su -> opening_hours string */
export function buildHours(week) {
  // Joined with "," (add) not ";" (override), or Saturday's rule would cut off Friday's late closing.
  return week.map((spans, i) => {
    if (!spans.length) return null; // days not mentioned are closed
    const times = spans.map(([from, to]) => {
      if (from === to) return '00:00-24:00';
      return `${from}-${to === '00:00' ? '24:00' : to}`;
    });
    return `${DAYS[i]} ${times.join(',')}`;
  }).filter(Boolean).join(', ') || 'off';
}

/** The reverse, for pre-filling the editor: reads the coming seven days. */
export function weekOf(shop, now) {
  const week = DAYS.map(() => []);
  const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  for (let i = 0; i < 7; i++) {
    const day = startOfDay(now, i);
    week[(day.getDay() + 6) % 7] = hoursOn(shop, day).spans.map((s) => [hhmm(s.from), hhmm(s.to)]);
  }
  return week;
}
