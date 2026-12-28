// Pure pricing logic: a plain script for the page, importable by the tests. Puts everything on globalThis.Comps.
{
const DAY = 86_400_000;
const GRADERS = ["PSA", "BGS", "CGC", "SGC", "TAG", "ACE"];

const GRADE_WORDS = "GEM|MINT|MT|NM|NEAR|EX|EXCELLENT|VG|VERY|GOOD|FAIR|POOR|PR|PRISTINE|GRADE|GRADED";
const GRADE_RE = new RegExp(
  `\\b(${GRADERS.join("|")})[\\s:#-]*(?:(?:${GRADE_WORDS})[\\s:+-]*){0,4}(10|[1-9](?:\\.5)?)(?![\\d./])`,
  "i",
);
// "PSA 10 candidate" is a raw card with an optimistic seller.
const HOPEFUL_RE = /\b(candidates?|contender|potential|worthy|ready|possible)\b|\b(10|9)\s*\?/i;

function parseGrade(title) {
  if (HOPEFUL_RE.test(title)) return null;
  const m = GRADE_RE.exec(title);
  return m ? { grader: m[1].toUpperCase(), grade: m[2] } : null;
}

const normalize = (s) =>
  ` ${String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’.]/g, "")
    .replace(/[^\p{L}\p{N}/]+/gu, " ")
    .trim()} `;

const hasPhrase = (haystack, phrase) => {
  const p = normalize(phrase);
  return p.trim() !== "" && haystack.includes(p);
};

const numberParts = (n) => {
  const s = String(n).toLowerCase().replace(/^#/, "").replace(/\s/g, "");
  const strip = (x) => x.replace(/^0+(?=\d)/, "");
  const [head, total] = s.split("/");
  return { head: strip(head), total: total && strip(total) };
};

// Compare card numbers, tolerating "004/102", "4/102" and "4". Null = can't tell.
function sameNumber(a, b) {
  if (!a || !b) return null;
  const x = numberParts(a);
  const y = numberParts(b);
  if (x.head !== y.head) return false;
  return !x.total || !y.total || x.total === y.total;
}

const LOT_RE =
  /\b(lots?|bundle|proxy|replica|reprint|custom|fake|you pick|u pick|pick your|choose your|your choice|complete your set|digital|mystery|repack|empty|case only)\b/i;

/** Why a sale isn't this card, or null when it is. */
function rejectReason(sale, card) {
  if (LOT_RE.test(sale.title)) return "Lot, reprint or pick-your-card listing";
  const text = normalize(`${sale.title} ${sale.detail ?? ""}`);
  for (const w of card.must_include ?? []) {
    if (!hasPhrase(text, w)) return `Title doesn't say “${w}”`;
  }
  for (const w of card.must_exclude ?? []) {
    if (hasPhrase(text, w)) return `Different version (“${w}”)`;
  }
  if (sameNumber(card.number, sale.number) === false) return `Different card number (${sale.number})`;
  return null;
}

const gradeKey = (sale) => (sale.grader && sale.grade ? `${sale.grader} ${sale.grade}` : "Raw");

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

function stats(sales) {
  if (!sales.length) return null;
  const p = sales.map((s) => s.price);
  return { avg: mean(p), median: median(p), low: Math.min(...p), high: Math.max(...p), count: p.length };
}

/** With enough sales to judge, anything over 3x or under 1/3 of the median is treated as a bad match. */
function findOutliers(sales) {
  if (sales.length < 4) return new Set();
  const mid = median(sales.map((s) => s.price));
  return new Set(sales.filter((s) => s.price > mid * 3 || s.price < mid / 3).map((s) => s.id));
}

const gradeOrder = (key) => {
  if (key === "Raw") return [1, 0, ""];
  const [grader, grade] = key.split(" ");
  return [grader === "PSA" ? 0 : 2, -(parseFloat(grade) || 0), grader];
};

/**
 * Group sales by grade with 30- and 90-day figures.
 * overrides: Map of sale id -> true (force count) / false (force skip), from the person's taps.
 */
function summarize(sales, { now = Date.now(), overrides = new Map() } = {}) {
  const groups = new Map();
  for (const s of sales) {
    if (now - Date.parse(s.date) > 90 * DAY) continue;
    const k = gradeKey(s);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(s);
  }
  return [...groups]
    .map(([key, list]) => {
      list.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
      const outliers = findOutliers(list.filter((s) => !s.hiddenOffer));
      const rows = list.map((s) => ({
        ...s,
        outlier: outliers.has(s.id),
        counted: overrides.get(s.id) ?? !(outliers.has(s.id) || s.hiddenOffer),
      }));
      const used = rows.filter((s) => s.counted);
      return {
        key,
        rows,
        d30: stats(used.filter((s) => now - Date.parse(s.date) <= 30 * DAY)),
        d90: stats(used),
      };
    })
    .sort((a, b) => {
      const x = gradeOrder(a.key);
      const y = gradeOrder(b.key);
      return x[0] - y[0] || x[1] - y[1] || x[2].localeCompare(y[2]);
    });
}

/** The number to list at: last 30 days when there are 3+ sales, otherwise 90 days. */
function suggest(group) {
  if (!group?.d90) return null;
  const recent = group.d30 && group.d30.count >= 3;
  const s = recent ? group.d30 : group.d90;
  return { price: s.avg, days: recent ? 30 : 90, count: s.count, thin: s.count < 3, low: s.low, high: s.high, median: s.median };
}

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");

// Noon local time, so a date never slides into the day before.
const toISO = (y, m, d) => new Date(y, m, d, 12).toISOString();

/** Check and tidy rows read from a screenshot or pasted text. Returns sales plus a count of what was dropped. */
function cleanRows(rows, now = Date.now()) {
  const sales = [];
  let dropped = 0;
  for (const r of Array.isArray(rows) ? rows : []) {
    const price = Number(String(r?.price ?? "").replace(/[$,\s]/g, ""));
    const d = /^(\d{4})-(\d\d)-(\d\d)$/.exec(String(r?.date ?? ""));
    const title = String(r?.title ?? "").trim().slice(0, 300);
    const date = d && toISO(+d[1], d[2] - 1, +d[3]);
    const age = date ? now - Date.parse(date) : NaN;
    if (!title || !(price > 0) || !(age > -1.5 * DAY) || age > 90.5 * DAY || (r.currency && r.currency !== "USD")) {
      dropped++;
      continue;
    }
    const fromTitle = parseGrade(title);
    const grader = GRADERS.find((g) => g === String(r.grader ?? "").toUpperCase());
    const grade = /^(10|[1-9](\.5)?)$/.exec(String(r.grade ?? ""))?.[1];
    const g = fromTitle ?? (grader && grade && !HOPEFUL_RE.test(title) ? { grader, grade } : { grader: null, grade: null });
    sales.push({
      id: `${normalize(title).trim().slice(0, 60)}|${price}|${d[0]}`,
      title, price, date, grader: g.grader, grade: g.grade,
      number: null,
      // eBay's public page strikes out the asking price and hides what the buyer paid.
      hiddenOffer: r.best_offer === true,
      source: String(r.source || "eBay").slice(0, 30),
      url: /^https:\/\//.test(String(r.url ?? "")) ? String(r.url) : null,
    });
  }
  return { sales, dropped };
}

/** Read text copied from an eBay sold-listings page. */
function parsePasted(text) {
  const parts = String(text).split(/\bSold\s+([A-Z][a-z]{2})[a-z]*\s+(\d{1,2}),?\s+(\d{4})/);
  const rows = [];
  for (let i = 1; i + 3 < parts.length; i += 4) {
    const month = MONTHS.indexOf(parts[i].toLowerCase());
    const body = parts[i + 3];
    const title = body.split("\n").map((l) => l.replace(/^new listing/i, "").replace(/opens in a new window.*/i, "").trim())
      .find((l) => l.length > 8 && !/^[$£€]/.test(l));
    const price = /(?<![A-Z] ?)\$\s?([\d,]+\.\d\d)(\s+to\s+\$)?/.exec(body);
    if (month < 0 || !title || !price || price[2]) continue;
    rows.push({
      title, price: price[1], currency: "USD",
      date: `${parts[i + 2]}-${String(month + 1).padStart(2, "0")}-${parts[i + 1].padStart(2, "0")}`,
      best_offer: /best offer accepted/i.test(body),
    });
  }
  return rows;
}

/** Rows from the CompSniper connector's search_sold_comps, in the shape cleanRows takes. */
function fromConnector(payload) {
  const items = Array.isArray(payload?.items) ? payload.items : [];
  return items.map((i) => {
    const paid = Number(i?.acceptedOfferPrice) > 0 ? i.acceptedOfferPrice : null;
    return {
      title: i?.title, price: paid ?? i?.soldPrice, currency: i?.currency,
      date: String(i?.soldDate ?? "").slice(0, 10),
      best_offer: i?.bestOfferAccepted === true && !paid,
      source: "eBay", url: i?.url,
    };
  });
}

/** Searches that cover every PSA grade, raw, and the card's own grader if it's another one. */
function searches(card) {
  const q = card.query.trim();
  const own = card.own?.split(" ")[0];
  const list = [`${q} PSA`, `${q} ${GRADERS.slice(0, 4).map((g) => `-${g}`).join(" ")}`];
  if (own && own !== "PSA" && GRADERS.includes(own)) list.push(`${q} ${own}`);
  return list;
}

/** Tidy prices Claude found by web search. These are never mixed into the averages. */
function cleanEstimates(rows, now = Date.now()) {
  return (Array.isArray(rows) ? rows : []).flatMap((r) => {
    const g = /^(raw|ungraded)$/i.test(String(r?.grade ?? "")) ? "Raw" : /^([a-z]+) (10|[1-9](?:\.5)?)$/i.exec(String(r?.grade ?? "").trim())?.[0].toUpperCase();
    const price = Number(String(r?.price ?? "").replace(/[$,\s]/g, ""));
    if (!g || !(price > 0) || !/^https:\/\//.test(String(r?.url ?? ""))) return [];
    const d = /^(\d{4})-(\d\d)-(\d\d)$/.exec(String(r.date ?? ""));
    const date = d ? toISO(+d[1], d[2] - 1, +d[3]) : null;
    return [{ grade: g, price, date, old: !date || now - Date.parse(date) > 90.5 * DAY, kind: r.kind === "sale" ? "sale" : "guide", source: String(r.source ?? "").slice(0, 40) || new URL(r.url).hostname, url: String(r.url) }];
  }).sort((a, b) => { const x = gradeOrder(a.grade), y = gradeOrder(b.grade); return x[0] - y[0] || x[1] - y[1]; });
}

/** Links to the pages worth checking, already filtered to the card and grade. */
function links(card, grade, now = Date.now()) {
  const e = encodeURIComponent;
  const q = card.query.trim();
  const skip = card.must_exclude.filter((w) => /^[\p{L}\p{N}]+$/u.test(w) && !normalize(q).includes(normalize(w))).slice(0, 6).map((w) => `-${w}`);
  const graded = grade === "Raw" ? GRADERS.slice(0, 4).map((g) => `-${g}`) : [grade];
  const ebay = [q, ...graded, ...skip].join(" ");
  const plain = grade === "Raw" ? q : `${q} ${grade}`;
  const research = (days) =>
    `https://www.ebay.com/sh/research?marketplace=EBAY-US&keywords=${e(plain)}&dayRange=${days}&startDate=${now - days * DAY}&endDate=${now}&categoryId=0&offset=0&limit=50&tabName=SOLD`;
  return {
    sold: `https://www.ebay.com/sch/i.html?_nkw=${e(ebay)}&LH_Sold=1&LH_Complete=1&_sop=13&_ipg=240`,
    research30: research(30),
    research90: research(90),
    goldin: `https://goldin.co/buy?search=${e(plain)}`,
    tcgplayer: `https://www.tcgplayer.com/search/all/product?q=${e(q)}`,
  };
}

globalThis.Comps = { parseGrade, sameNumber, rejectReason, gradeKey, median, summarize, suggest, cleanRows, parsePasted, fromConnector, searches, cleanEstimates, links };
}
