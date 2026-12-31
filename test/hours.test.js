import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHours, holidayOn, hoursOn, isStale, specialDay, statusAt, weekOf } from '../hours.js';
import { fullName, searchShops, toShop } from '../osm.js';

const shop = (hours) => ({ hours, lat: 51.5, lon: -0.1, country: 'gb', state: 'England' });
const at = (d, h = 12, m = 0) => new Date(2026, 5, d, h, m); // June 2026: the 1st is a Monday
const times = (r) => r.spans.map((s) => [s.from.getHours(), s.to.getHours()]);

test('hours change with the day', () => {
  const s = shop('Mo-Sa 08:00-22:00; Su 11:00-17:00');
  assert.deepEqual(times(hoursOn(s, at(6))), [[8, 22]]);
  assert.deepEqual(times(hoursOn(s, at(7))), [[11, 17]]);
  assert.equal(hoursOn(shop('Mo-Sa 08:00-22:00'), at(7)).kind, 'closed');
});

test('lunch breaks give two spans', () => {
  assert.deepEqual(times(hoursOn(shop('Mo-Fr 09:00-13:00,14:00-18:00'), at(1))), [[9, 13], [14, 18]]);
});

test('late closing belongs to the day it opened', () => {
  const s = shop('Fr 18:00-02:00');
  assert.deepEqual(times(hoursOn(s, at(5))), [[18, 2]]);
  assert.equal(hoursOn(s, at(6)).kind, 'closed');
  assert.equal(statusAt(s, at(6, 1)).open, true);
});

test('24-hour shops, including ones that close on some days', () => {
  assert.equal(hoursOn(shop('24/7'), at(3)).kind, 'allday');
  const s = shop('Mo 06:00-24:00; Tu-Fr 00:00-24:00; Sa 00:00-22:00');
  assert.deepEqual(times(hoursOn(s, at(1))), [[6, 0]]);
  assert.equal(hoursOn(s, at(3)).kind, 'allday');
  assert.deepEqual(times(hoursOn(s, at(6))), [[0, 22]]);
});

test('status reports the next change', () => {
  const s = shop('Mo-Fr 09:00-17:00');
  assert.deepEqual(statusAt(s, at(1, 10)), { open: true, change: at(1, 17) });
  assert.deepEqual(statusAt(s, at(5, 18)), { open: false, change: at(8, 9) });
});

test('public holidays', () => {
  const christmas = new Date(2026, 11, 25);
  assert.equal(hoursOn(shop('Mo-Su 08:00-20:00; PH off'), christmas).kind, 'closed');
  assert.equal(specialDay(shop('Mo-Su 08:00-20:00'), christmas), holidayOn(shop('24/7'), christmas));
  assert.equal(specialDay(shop('Mo-Su 08:00-20:00; PH off'), christmas), null);
  assert.equal(holidayOn(shop('24/7'), at(3)), null);
  assert.equal(holidayOn({ custom: '24/7' }, christmas), null);
});

test('missing and broken data', () => {
  assert.equal(hoursOn(shop(null), at(1)).kind, 'none');
  assert.equal(hoursOn(shop('ring the bell!!'), at(1)).kind, 'unreadable');
  assert.equal(statusAt(shop('ring the bell!!'), at(1)).open, null);
});

test('hours you enter win, and survive a round trip through the editor', () => {
  const week = [[['09:00', '13:00'], ['14:00', '18:00']], [], [['00:00', '00:00']], [], [['18:00', '02:00']], [['10:00', '00:00']], []];
  const s = { ...shop('24/7'), custom: buildHours(week) };
  assert.equal(hoursOn(s, at(2)).kind, 'closed');
  assert.equal(hoursOn(s, at(3)).kind, 'allday');
  assert.deepEqual(weekOf(s, at(1)), week);
  assert.equal(hoursOn({ custom: buildHours(week.map(() => [])) }, at(1)).kind, 'closed');
});

test('reads a search result and drops unsafe links', () => {
  const s = toShop({
    osm_type: 'way', osm_id: 12, name: 'Shop', display_name: 'Shop, X', lat: '1', lon: '2',
    address: { road: 'High St', suburb: 'Newtown', city: 'Town', country_code: 'gb' },
    extratags: { opening_hours: '24/7', website: 'javascript:alert(1)' },
  });
  assert.deepEqual([s.id, s.address, s.hours, s.website], ['W12', 'High St, Newtown, Town', '24/7', null]);
});

test('nicknames and split names still find the shop', async (t) => {
  assert.equal(fullName('Woolies metro'), 'woolworths metro');
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    const q = new URL(url).searchParams.get('q');
    asked.push(q);
    const hit = { osm_type: 'node', osm_id: 1, name: 'Kidstuff', display_name: 'Kidstuff', lat: '1', lon: '2' };
    return Response.json(q.startsWith('Kidstuff') ? [hit] : []);
  });
  assert.equal((await searchShops('Kid stuff', 'Chatswood')).length, 1);
  assert.deepEqual(asked, ['Kid stuff, Chatswood', 'Kidstuff, Chatswood']);
});

test('built-in hours fill gaps but never override', () => {
  const kidstuff = { ...shop(null), id: 'N6569423589', lat: -33.8, lon: 151.2, country: 'au', state: 'New South Wales' };
  const day = (d) => hoursOn(kidstuff, new Date(2026, 11, d)).spans.map((s) => [s.from.getHours(), s.from.getMinutes(), s.to.getHours()]);
  assert.deepEqual([26, 27, 28, 29, 31].map(day), [[[9, 0, 18]], [[10, 0, 17]], [[10, 0, 17]], [[9, 30, 18]], [[9, 30, 18]]]);
  assert.equal(hoursOn({ ...kidstuff, hours: '24/7' }, at(1)).kind, 'allday');
  assert.equal(hoursOn({ ...kidstuff, custom: '24/7' }, at(1)).kind, 'allday');
});

test('days when usual hours cannot be trusted', () => {
  // The case that caught this out: Target Chatswood's listing says 9pm, but it shut at 6pm on New Year's Eve.
  const target = { hours: 'Mo-We,Fr 09:00-20:00; Th 09:00-21:00; Sa-Su 09:00-19:00', lat: -33.8, lon: 151.2, country: 'au', state: 'New South Wales' };
  assert.equal(specialDay(target, new Date(2026, 11, 31, 15)), 'New Year’s Eve');
  assert.ok(specialDay({ ...target, hours: 'Mo-Su 09:00-17:00; PH off' }, new Date(2026, 11, 31)));
  assert.ok(specialDay(target, new Date(2027, 0, 1)));
  assert.match(specialDay(target, new Date(2027, 0, 25)), /^Day before /); // Australia Day is the 26th
  assert.match(specialDay(target, new Date(2027, 0, 27)), /^Day after /);
  assert.equal(specialDay(target, new Date(2027, 1, 10)), null);
});

test('old or undated listings count as stale', () => {
  const now = new Date(2026, 11, 31);
  assert.equal(isStale({ confirmed: '2023-05-05' }, now), true);
  assert.equal(isStale({ confirmed: null }, now), true);
  assert.equal(isStale({ confirmed: '2026-10-31' }, now), false);
});
