// Pure pricing logic, shared by the server, the browser and the tests.

const DAY = 86_400_000;
export const GRADERS = ["PSA", "BGS", "CGC", "SGC", "TAG", "ACE"];

const GRADE_WORDS = "GEM|MINT|MT|NM|NEAR|EX|EXCELLENT|VG|VERY|GOOD|FAIR|POOR|PR|PRISTINE|GRADE|GRADED";
const GRADE_RE = new RegExp(
  `\\b(${GRADERS.join("|")})[\\s:#-]*(?:(?:${GRADE_WORDS})[\\s:+-]*){0,4}(10|[1-9](?:\\.5)?)(?![\\d./])`,
  "i",
);
// "PSA 10 candidate" is a raw card with an optimistic seller.
const HOPEFUL_RE = /\b(candidates?|contender|potential|worthy|ready|possible)\b|\b(10|9)\s*\?/i;

export function parseGrade(title) {
  if (HOPEFUL_RE.test(title)) return null;
  const m = GRADE_RE.exec(title);
  return m ? { grader: m[1].toUpperCase(), grade: m[2] } : null;
}

export const normalize = (s) =>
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
export function sameNumber(a, b) {
  if (!a || !b) return null;
  const x = numberParts(a);
  const y = numberParts(b);
  if (x.head !== y.head) return false;
  return !x.total || !y.total || x.total === y.total;
}

const LOT_RE =
  /\b(lots?|bundle|proxy|replica|reprint|custom|fake|you pick|u pick|pick your|choose your|your choice|complete your set|digital|mystery|repack|empty|case only)\b/i;

/** Why a sale isn't this card, or null when it is. */
export function rejectReason(sale, card) {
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

export const gradeKey = (sale) => (sale.grader && sale.grade ? `${sale.grader} ${sale.grade}` : "Raw");

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
export const median = (xs) => {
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
export function findOutliers(sales) {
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
export function summarize(sales, { now = Date.now(), overrides = new Map() } = {}) {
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
      const outliers = findOutliers(list);
      const rows = list.map((s) => ({
        ...s,
        outlier: outliers.has(s.id),
        counted: overrides.get(s.id) ?? !outliers.has(s.id),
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
export function suggest(group) {
  if (!group?.d90) return null;
  const recent = group.d30 && group.d30.count >= 3;
  const s = recent ? group.d30 : group.d90;
  return { price: s.avg, days: recent ? 30 : 90, count: s.count, thin: s.count < 3, low: s.low, high: s.high, median: s.median };
}
