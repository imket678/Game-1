import {
  activeHours, buildHours, dateKey, extraFor, formatTime, hoursOn, isStale, specialDay, startOfDay, statusAt, weekOf,
} from './hours.js';
import { fullName, lookupShops, searchShops } from './osm.js';

const $ = (id) => document.getElementById(id);
const RETRY_MS = 10 * 60e3;

const load = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const save = (key, value) => localStorage.setItem(key, JSON.stringify(value));

let shops = load('shops', []);
let checkedAt = load('checkedAt', null); // time of the last successful update
let lastAttempt = 0;
let updating = false;
let results = null; // null = no online search on screen
const expanded = new Set();

// ---------- small DOM helper (text only, so map data can never inject HTML) ----------
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k in node) node[k] = v; else node.setAttribute(k, v);
  }
  node.append(...children.filter((c) => c != null));
  return node;
}

// ---------- shop cards ----------
const dayName = (d) => d.toLocaleDateString([], { weekday: 'long' });

function hoursText({ kind, spans }) {
  if (kind === 'none') return 'Hours not listed';
  if (kind === 'unreadable') return 'Hours unclear';
  if (kind === 'closed') return 'Closed';
  if (kind === 'allday') return 'Open 24 hours';
  return spans.map((s) => `${formatTime(s.from)} – ${formatTime(s.to)}`.replace(/\s/g, '\u00a0') + (s.uncertain ? ' (uncertain)' : '')).join(', ');
}

function changeText(change, now) {
  if (change < startOfDay(now, 1)) return formatTime(change);
  if (change < startOfDay(now, 2)) return `${formatTime(change)} tomorrow`;
  if (change < startOfDay(now, 7)) return `${dayName(change)} ${formatTime(change)}`;
  return change.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

function badge(shop, now) {
  const { open, change } = statusAt(shop, now);
  if (open === null) return null;
  // Never claim "open now" on a day when the usual hours may not apply.
  if (specialDay(shop, now)) return null;
  const when = change && (open ? `closes ${changeText(change, now)}` : `opens ${changeText(change, now)}`);
  return el('p', { className: `status ${open ? 'open' : 'shut'}` },
    el('strong', {}, open ? 'Usually open now' : 'Usually closed now'), when ? ` · ${when}` : '');
}

function weekTable(shop, now) {
  const rows = Array.from({ length: 7 }, (_, i) => {
    const day = startOfDay(now, i);
    const special = specialDay(shop, day);
    return el('tr', {},
      el('th', { scope: 'row' }, i ? dayName(day) : 'Today', special ? el('small', {}, `${special}: may differ`) : null),
      el('td', {}, hoursText(hoursOn(shop, day))));
  });
  return el('table', {}, el('tbody', {}, ...rows));
}

const mapsLink = (shop) => 'https://www.google.com/maps/search/?' +
  new URLSearchParams({ api: '1', query: [shop.name, shop.address].filter(Boolean).join(', ') });

function sourceText(shop, now) {
  if (shop.custom) return 'Usual hours, entered by you.';
  const extra = extraFor(shop);
  if (extra) return `Usual hours from ${extra.source}, checked ${extra.checked}. These don’t update automatically.`;
  if (!shop.confirmed) return 'Usual hours from OpenStreetMap. No record of when they were last confirmed.';
  return `Usual hours from OpenStreetMap, last confirmed ${shop.confirmed}${isStale(shop, now) ? ', so they may be out of date' : ''}.`;
}

function card(shop, now, isSaved) {
  const key = `${isSaved}:${shop.id}`;
  const today = hoursOn(shop, now);
  const known = today.kind !== 'none' && today.kind !== 'unreadable';
  const special = known ? specialDay(shop, now) : null;
  const node = el('li', { className: 'card' },
    el('h3', {}, shop.name),
    shop.address ? el('p', { className: 'address' }, shop.address) : null,
    known ? el('p', { className: 'label' }, special ? `Usual ${dayName(now)} hours, may be wrong today` : `Usual ${dayName(now)} hours`) : null,
    el('p', { className: `today ${today.kind}${special ? ' doubtful' : ''}` }, hoursText(today)),
    badge(shop, now));

  if (special) {
    node.append(el('p', { className: 'warn' }, `${special}: shops often change their hours, and this app can’t see those changes. Check before you go.`));
  }
  if (today.kind === 'none') {
    node.append(el('p', { className: 'note' }, isSaved
      ? 'Nobody has added hours for this shop yet. You can enter them yourself.'
      : 'Nobody has added hours for this shop yet. Save it to enter them yourself.'));
  }
  if (today.kind === 'unreadable') node.append(el('p', { className: 'note' }, `Listed as: ${activeHours(shop)}`));
  if (shop.missing && !shop.custom) {
    node.append(el('p', { className: 'warn' }, 'No longer on OpenStreetMap, so it may have closed or moved. These are the last known hours.'));
  }

  if (known) node.append(el('p', { className: 'note' }, sourceText(shop, now)));

  const actions = el('div', { className: 'actions' }, el('a', {
    href: mapsLink(shop), target: '_blank', rel: 'noopener noreferrer', className: `check${special ? ' primary' : ''}`,
  }, 'Check today on Google Maps'));
  if (known) {
    const isOpen = expanded.has(key);
    actions.append(el('button', {
      type: 'button', 'aria-expanded': String(isOpen),
      onclick: () => { expanded[isOpen ? 'delete' : 'add'](key); render(); },
    }, isOpen ? 'Hide week' : 'Next 7 days'));
  }
  if (isSaved) {
    actions.append(
      el('button', { type: 'button', onclick: () => openEditor(shop) }, today.kind === 'none' ? 'Enter hours' : 'Edit hours'),
      el('button', { type: 'button', onclick: () => removeShop(shop) }, 'Remove'));
  } else if (shops.some((s) => s.id === shop.id)) {
    actions.append(el('span', { className: 'saved' }, 'Saved'));
  } else {
    actions.append(el('button', { type: 'button', className: 'primary', onclick: () => addShop(shop) }, 'Save shop'));
  }
  if (shop.website) actions.append(el('a', { href: shop.website, target: '_blank', rel: 'noopener noreferrer' }, 'Website'));
  node.append(actions);

  if (expanded.has(key)) {
    node.append(weekTable(shop, now));
  }
  return node;
}

function render() {
  const now = new Date();
  $('date').textContent = now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });

  const words = fullName($('query').value).trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = shops
    .filter((s) => words.every((w) => `${s.name} ${s.address}`.toLowerCase().includes(w)))
    .sort((a, b) => a.name.localeCompare(b.name));
  $('shops').replaceChildren(...matches.map((s) => card(s, now, true)));
  $('empty').hidden = matches.length > 0;
  $('empty').textContent = shops.length
    ? 'None of your saved shops match. Press “Find shop” to look it up.'
    : 'No shops saved yet. Search for one above and save it.';

  $('results-section').hidden = results === null;
  $('results').replaceChildren(...(results ?? []).map((s) => card(s, now, false)));

  $('updated').textContent = updating ? 'Checking for new hours…'
    : checkedAt ? `Listings last checked ${changeTextPast(new Date(checkedAt), now)}.` : '';
  $('refresh').hidden = !shops.some((s) => !s.manual);
  $('refresh').disabled = updating;
}

const changeTextPast = (d, now) =>
  (dateKey(d) === dateKey(now) ? `today at ${formatTime(d)}` : `on ${d.toLocaleDateString([], { day: 'numeric', month: 'long' })}`);

// ---------- saved shops ----------
function saveShops() { save('shops', shops); render(); }

function addShop(shop) {
  shops.push(shop);
  if (!checkedAt) { checkedAt = Date.now(); save('checkedAt', checkedAt); }
  saveShops();
}

function removeShop(shop) {
  if (!confirm(`Remove ${shop.name} from your shops?`)) return;
  shops = shops.filter((s) => s.id !== shop.id);
  saveShops();
}

/** Fetches fresh hours if they haven't been checked yet today. */
async function update(force = false) {
  const ids = shops.filter((s) => !s.manual).map((s) => s.id);
  if (updating || !ids.length) return;
  if (!force) {
    if (checkedAt && dateKey(new Date(checkedAt)) === dateKey(new Date())) return;
    if (Date.now() - lastAttempt < RETRY_MS) return;
  }
  updating = true;
  lastAttempt = Date.now();
  $('update-error').textContent = '';
  render();
  try {
    const fresh = new Map((await lookupShops(ids)).map((s) => [s.id, s]));
    shops = shops.map((s) => {
      if (!ids.includes(s.id)) return s;
      const f = fresh.get(s.id);
      return f ? { ...f, custom: s.custom } : { ...s, missing: true };
    });
    checkedAt = Date.now();
    save('checkedAt', checkedAt);
    save('shops', shops);
  } catch {
    $('update-error').textContent = 'Couldn’t check for new hours. Showing the last known ones.';
  } finally {
    updating = false;
    render();
  }
}

// ---------- online search ----------
let searchNo = 0;
$('search').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('query').value.trim();
  const area = $('area').value.trim();
  if (!name) return;
  save('area', area);
  const mine = ++searchNo;
  const message = $('results-message');
  $('find').disabled = true;
  results = [];
  message.textContent = 'Searching…';
  render();
  try {
    const found = await searchShops(name, area);
    if (mine !== searchNo) return;
    results = found;
    message.textContent = found.length ? ''
      : `Nothing found for “${name}”${area ? ` in ${area}` : ''}. Check the spelling, try a nearby town, or add the shop by hand.`;
  } catch {
    if (mine === searchNo) message.textContent = 'The search didn’t work. Check your connection and try again.';
  } finally {
    $('find').disabled = false;
    render();
  }
});

$('query').addEventListener('input', () => {
  searchNo++; // typing makes any search in progress out of date
  results = null;
  render();
});

// ---------- hours editor ----------
const LONG_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
let editing = null; // shop being edited, or null when adding by hand
let week = [];

function openEditor(shop) {
  editing = shop;
  week = shop ? weekOf(shop, new Date()) : LONG_DAYS.map(() => []);
  $('editor-title').textContent = shop ? `Hours for ${shop.name}` : 'Add a shop by hand';
  $('name-field').hidden = Boolean(shop);
  $('new-name').required = !shop;
  $('new-name').value = '';
  $('use-osm').hidden = !(shop?.custom && !shop.manual);
  renderEditor();
  $('editor').showModal();
}

function renderEditor() {
  $('days').replaceChildren(...week.map((spans, d) => {
    const time = (span, i, label) => el('input', {
      type: 'time', required: true, value: span[i], 'aria-label': `${LONG_DAYS[d]} ${label}`,
      oninput: (e) => { span[i] = e.target.value; },
    });
    const row = el('fieldset', {}, el('legend', {}, LONG_DAYS[d]));
    if (!spans.length) row.append(el('span', { className: 'note' }, 'Closed'));
    spans.forEach((span, i) => row.append(el('div', { className: 'span' },
      time(span, 0, 'opens'), '–', time(span, 1, 'closes'),
      el('button', {
        type: 'button', 'aria-label': `Remove ${LONG_DAYS[d]} hours`,
        onclick: () => { spans.splice(i, 1); renderEditor(); },
      }, '✕'))));
    const tools = el('div', { className: 'actions' }, el('button', {
      type: 'button',
      onclick: () => { spans.push(spans.length ? ['14:00', '18:00'] : ['09:00', '17:00']); renderEditor(); },
    }, spans.length ? 'Add another time' : 'Add hours'));
    if (d && week[d - 1].length) {
      tools.append(el('button', {
        type: 'button',
        onclick: () => { week[d] = week[d - 1].map((s) => [...s]); renderEditor(); },
      }, `Same as ${LONG_DAYS[d - 1]}`));
    }
    row.append(tools);
    return row;
  }));
}

$('editor-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const custom = buildHours(week);
  if (editing) {
    shops = shops.map((s) => (s.id === editing.id ? { ...s, custom } : s));
  } else {
    const name = $('new-name').value.trim();
    if (!name) return;
    const near = shops.find((s) => s.country); // so public holidays are flagged here too
    shops.push({
      id: `manual-${Date.now()}`, manual: true, name, address: '', custom,
      lat: near?.lat, lon: near?.lon, country: near?.country, state: near?.state,
    });
    $('query').value = '';
    results = null;
  }
  $('editor').close();
  saveShops();
});
$('use-osm').addEventListener('click', () => {
  shops = shops.map((s) => (s.id === editing.id ? { ...s, custom: undefined } : s));
  $('editor').close();
  saveShops();
});
$('cancel').addEventListener('click', () => $('editor').close());
$('add-another').addEventListener('click', () => {
  $('query').value = '';
  results = null;
  render();
  $('query').focus();
  $('query').scrollIntoView({ block: 'center' });
});
$('add-manual').addEventListener('click', () => openEditor(null));
$('refresh').addEventListener('click', () => update(true));

// ---------- keep it current ----------
// Runs on opening, on returning to the app, and every 30s, so an app left open rolls over at midnight.
function tick() {
  if (document.hidden) return;
  render();
  update();
}
let lastMinute = '';
setInterval(() => {
  const minute = new Date().toString().slice(0, 21);
  if (minute !== lastMinute) { lastMinute = minute; tick(); }
}, 30e3);
document.addEventListener('visibilitychange', tick);
window.addEventListener('online', () => { lastAttempt = 0; tick(); });
window.addEventListener('storage', () => { // changed in another tab
  shops = load('shops', []);
  checkedAt = load('checkedAt', null);
  render();
});

$('area').value = load('area', '');
tick();
navigator.serviceWorker?.register('./sw.js').catch(() => {});
