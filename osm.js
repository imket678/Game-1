// OpenStreetMap lookups through the free Nominatim service (no key needed).
// Usage policy: max 1 request/second, no search-as-you-type.
const BASE = 'https://nominatim.openstreetmap.org';
const COMMON = { format: 'jsonv2', extratags: '1', addressdetails: '1' };

async function get(path, params) {
  const res = await fetch(`${BASE}/${path}?${new URLSearchParams({ ...COMMON, ...params })}`, {
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`OpenStreetMap replied ${res.status}`);
  return res.json();
}

const pause = () => new Promise((r) => setTimeout(r, 1100)); // stay under 1 request/second

const webLink = (url) => (/^https?:\/\//i.test(url ?? '') ? url : null);

export function toShop(r) {
  const a = r.address ?? {};
  const tags = r.extratags ?? {};
  const street = [a.house_number, a.road].filter(Boolean).join(' ');
  // Big cities have many branches of a chain, so the suburb is what tells them apart.
  const places = new Set([street, a.suburb, a.village, a.town, a.city, a.postcode].filter(Boolean));
  return {
    id: r.osm_type[0].toUpperCase() + r.osm_id,
    name: r.name || r.display_name.split(',')[0],
    address: [...places].join(', '),
    lat: Number(r.lat),
    lon: Number(r.lon),
    country: a.country_code,
    state: a.state,
    hours: tags.opening_hours ?? null,
    confirmed: tags['check_date:opening_hours'] ?? null,
    website: webLink(tags.website ?? tags['contact:website']),
  };
}

const NICKNAMES = { woolies: 'woolworths', maccas: "mcdonald's" };
export const fullName = (text) => text.replace(/[a-z]+/gi, (word) => NICKNAMES[word.toLowerCase()] ?? word);

export async function searchShops(name, area) {
  const search = async (shop) => {
    const q = area ? `${shop}, ${area}` : shop;
    return (await get('search', { q, layer: 'poi', limit: '20' })).map(toShop);
  };
  const full = fullName(name.trim());
  const found = await search(full);
  const joined = full.replace(/\s+/g, '');
  if (found.length || joined === full) return found;
  // "Kid stuff" finds nothing where "Kidstuff" does, so try again as one word.
  await pause();
  return search(joined);
}

export async function lookupShops(ids) {
  const found = [];
  for (let i = 0; i < ids.length; i += 50) {
    if (i) await pause();
    found.push(...(await get('lookup', { osm_ids: ids.slice(i, i + 50).join(',') })).map(toShop));
  }
  return found;
}
