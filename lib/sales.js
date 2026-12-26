import { CompsAPI, QuotaExceededError, AuthenticationError, RateLimitError } from "compsapi";
import { GRADERS, gradeKey, parseGrade, rejectReason } from "../public/pricing.js";

const DAYS = 90;
const CACHE_MS = 6 * 60 * 60 * 1000;
const cache = new Map();

export const SOURCE_NAMES = { ebay: "eBay", goldin: "Goldin", fanatics: "Fanatics Collect", tcgplayer: "TCGplayer" };

const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

const cleanGrade = (g) => /\b(10|[1-9](?:\.5)?)\b/.exec(String(g ?? ""))?.[1] ?? null;

/** Turn one CompsAPI row into the app's sale shape, or null when it can't be priced. */
export function toSale(item, source) {
  const raw = item.raw ?? {};
  // Goldin's price can be the hammer price; what the buyer paid includes the premium.
  const price = (source === "goldin" ? num(raw.price_incl_bp) : null) ?? num(item.price);
  if (!price || price <= 0 || !item.last_sold || Number.isNaN(Date.parse(item.last_sold))) return null;

  const card = item.card ?? {};
  const parsed = parseGrade(item.title ?? "");
  let grader = card.grader ?? item.authenticity?.grader ?? null;
  let grade = cleanGrade(card.grade ?? item.authenticity?.grade);
  if (!grader || !grade) {
    grader = parsed?.grader ?? grader;
    grade = parsed?.grade ?? grade;
  }
  const slabbed = Boolean(grader || card.graded || parsed);
  return {
    id: `${source}:${item.item_id}:${item.last_sold}`,
    source,
    title: item.title ?? "",
    detail: [raw.variant, raw.language].filter((x) => typeof x === "string").join(" "),
    number: card.card_number ?? null,
    date: item.last_sold,
    price,
    url: /^https?:\/\//.test(item.url ?? "") ? item.url : null,
    grader: grader ? String(grader).toUpperCase() : null,
    grade,
    // A slab whose grade can't be read must not be averaged in with raw cards.
    unreadable: slabbed && !(grader && grade),
    condition: item.condition ?? card.condition ?? null,
    auction: item.format === "AUCTION" || source === "goldin",
  };
}

export function filterSales(sales, card) {
  const kept = [];
  const rejected = [];
  const seen = new Set();
  for (const s of sales) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    const reason = s.unreadable ? "Graded, but the grade isn't stated" : rejectReason(s, card);
    if (reason) rejected.push({ title: s.title, price: s.price, date: s.date, source: s.source, grade: gradeKey(s), reason });
    else kept.push(s);
  }
  return { kept, rejected };
}

function friendly(err) {
  if (err instanceof QuotaExceededError) return "Monthly CompsAPI quota used up";
  if (err instanceof AuthenticationError) return "CompsAPI key was rejected";
  if (err instanceof RateLimitError) return "Too many lookups at once; wait a minute";
  return "Didn't respond";
}

async function pull(client, source, params, maxPages) {
  const items = [];
  let more = false;
  for await (const page of client.iterSoldPages(
    { q: params.q, source, days: DAYS, size: 240, ...params },
    { maxPages },
  )) {
    items.push(...(page.items ?? []));
    more = Boolean(page.next_page);
  }
  const oldest = items.reduce((min, i) => (i.last_sold && (!min || i.last_sold < min) ? i.last_sold : min), null);
  // Results are newest first, so stopping early means the older part of the window is missing.
  return { items, partialSince: more ? oldest : null };
}

export async function findSales(card, { client, now = Date.now() } = {}) {
  const key = JSON.stringify([card.search_query, card.number, card.category, card.must_include, card.must_exclude, card.slab?.grader]);
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_MS) return hit.value;

  client ??= new CompsAPI({ timeoutMs: 30_000, maxRetries: 1 });
  const q = card.search_query;
  const pages = Math.max(1, Number(process.env.EBAY_MAX_PAGES) || 2);
  const ebay = { q, cards: true, exclude: "junk" };
  const slabGrader = card.slab?.grader?.toUpperCase();

  const jobs = [
    { source: "ebay", label: "eBay PSA", params: { ...ebay, grader: "PSA" }, pages },
    { source: "ebay", label: "eBay raw", params: { ...ebay, graded: false }, pages },
    { source: "goldin", label: "Goldin", params: { q }, pages: 1 },
    { source: "fanatics", label: "Fanatics Collect", params: { q }, pages: 1 },
  ];
  if (card.category === "tcg") jobs.push({ source: "tcgplayer", label: "TCGplayer", params: { q }, pages: 1 });
  if (slabGrader && slabGrader !== "PSA" && GRADERS.includes(slabGrader)) {
    jobs.push({ source: "ebay", label: `eBay ${slabGrader}`, params: { ...ebay, grader: slabGrader }, pages: 1 });
  }

  const results = await Promise.allSettled(jobs.map((j) => pull(client, j.source, j.params, j.pages)));
  const all = [];
  const sources = results.map((r, i) => {
    const { source, label } = jobs[i];
    if (r.status === "rejected") {
      console.error(`${label} failed:`, r.reason?.message);
      return { source, label, ok: false, error: friendly(r.reason) };
    }
    const sales = r.value.items.map((it) => toSale(it, source)).filter(Boolean);
    all.push(...sales.filter((s) => now - Date.parse(s.date) <= DAYS * 86_400_000));
    return { source, label, ok: true, found: sales.length, partialSince: r.value.partialSince };
  });

  const { kept, rejected } = filterSales(all, card);
  const value = { sales: kept, rejected, sources, fetchedAt: new Date(now).toISOString() };
  // Don't pin a half-failed lookup for six hours.
  if (sources.every((s) => s.ok)) {
    cache.set(key, { at: now, value });
    if (cache.size > 200) cache.delete(cache.keys().next().value);
  }
  return value;
}
