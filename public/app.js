import { summarize, suggest } from "/pricing.js";

const $ = (id) => document.getElementById(id);
const SOURCES = { ebay: "eBay", goldin: "Goldin", fanatics: "Fanatics Collect", tcgplayer: "TCGplayer" };
const PSA = ["10", "9", "8", "7", "6", "5", "4", "3", "2", "1"].map((g) => `PSA ${g}`);
const RECENT = "recent-cards";

let status = {};
let view = null; // { card, result, thumb, overrides, picked, demo }

const usd = (n) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: n < 100 ? 2 : 0, maximumFractionDigits: n < 100 ? 2 : 0 });
const day = (iso) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const nSales = (n) => `${n} ${n === 1 ? "sale" : "sales"}`;

function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k in node) node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
  return node;
}

function show(id) {
  for (const s of ["home", "busy", "result"]) $(s).hidden = s !== id;
  scrollTo(0, 0);
}
function busy(text, img) {
  $("busy-text").textContent = text;
  $("busy-img").hidden = !img;
  if (img) $("busy-img").src = img;
  show("busy");
}

// ---------- server ----------
function askPasscode() {
  const d = $("lock");
  d.querySelector("form").reset();
  d.returnValue = "";
  d.showModal();
  return new Promise((done) =>
    d.addEventListener("close", () => {
      if (d.returnValue === "ok") localStorage.setItem("passcode", d.querySelector("input").value);
      done(d.returnValue === "ok");
    }, { once: true }),
  );
}

async function post(path, body) {
  for (;;) {
    let res;
    try {
      res = await fetch(path, {
        method: "POST",
        headers: { "content-type": "application/json", "x-passcode": encodeURIComponent(localStorage.getItem("passcode") ?? "") },
        body: JSON.stringify(body),
      });
    } catch {
      throw new Error("Can't reach the app's server. Check your connection.");
    }
    const data = await res.json().catch(() => ({}));
    if (res.ok) return data;
    if (res.status === 401) {
      localStorage.removeItem("passcode");
      if (await askPasscode()) continue;
    }
    throw new Error(data.error ?? "Something went wrong. Try again.");
  }
}

// ---------- photo ----------
async function shrink(file, max, quality) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * k);
    c.height = Math.round(img.naturalHeight * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", quality);
  } catch {
    throw new Error("That file couldn't be opened as a photo.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function fromPhoto(input) {
  const file = input.files[0];
  input.value = "";
  if (!file) return;
  try {
    const [full, thumb] = await Promise.all([shrink(file, 2000, 0.86), shrink(file, 220, 0.7)]);
    busy("Reading the card", full);
    const card = await post("/api/identify", { mediaType: "image/jpeg", data: full.split(",")[1] });
    await lookUp(card, thumb, full);
  } catch (err) {
    fail(err);
  }
}

async function lookUp(card, thumb, photo = thumb) {
  busy(`Finding sold prices for ${card.name || card.search_query}`, photo);
  let result = null;
  let error = null;
  try {
    result = await post("/api/prices", {
      search_query: card.search_query, category: card.category, number: card.number,
      must_include: card.must_include, must_exclude: card.must_exclude,
      slab: card.slab && { grader: card.slab.grader },
    });
  } catch (err) {
    error = err.message; // keep the identified card on screen
  }
  open({ card, result, error, thumb });
  if (result) remember();
}

function open(v) {
  view = { overrides: new Map(), ...v };
  const groups = view.result ? summarize(view.result.sales) : [];
  const has = (k) => groups.some((g) => g.key === k);
  const { slab } = view.card;
  const own = slab ? `${slab.grader.toUpperCase()} ${/10|[1-9](\.5)?/.exec(slab.grade)?.[0] ?? slab.grade}` : null;
  // A photographed card with no slab is raw: a graded price would be the wrong one to list at.
  view.own = own ?? (view.thumb ? "Raw" : null);
  view.picked ??= view.own ?? (has("PSA 10") ? "PSA 10" : (groups[0]?.key ?? "PSA 10"));
  render();
  show("result");
}

function fail(err) {
  show("home");
  notice(err.message);
}
function notice(text, ...extra) {
  $("setup").hidden = false;
  $("setup").replaceChildren(el("p", {}, text), ...extra);
}

// ---------- result ----------
function render() {
  const { card, result, thumb } = view;
  const groups = result ? summarize(result.sales, { overrides: view.overrides }) : [];
  const group = groups.find((g) => g.key === view.picked);
  const facts = [card.year, card.set, card.number && `#${card.number.replace(/^#/, "")}`, card.variant, card.language !== "English" && card.language];

  $("result").replaceChildren(
    ...[
      el("div", { className: "bar" },
        el("button", { className: "quiet", onclick: goHome }, "Back"),
        el("button", { className: "primary", onclick: () => $("photo").click() }, "Next card")),
      view.demo && el("div", { className: "notice", style: "margin: 0 0 12px" }, "Example only. This card and every price on this page are made up."),
      el("div", { className: "slab" },
        el("header", {},
          thumb && el("img", { src: thumb, alt: "Your photo" }),
          el("div", {}, el("b", {}, card.name || card.search_query), el("p", {}, facts.filter(Boolean).join(" · "))),
          !view.demo && el("button", { className: "quiet", onclick: edit }, "Fix")),
        card.confidence && card.confidence !== "high" &&
          el("p", { className: "check" }, `Check this is your card. ${card.note ?? "Some details were hard to read."}`),
        result && el("div", { className: "tabs" }, [...new Set([view.own ?? "PSA 10", "PSA 10", "PSA 9", "Raw"])].map((k) =>
          el("button", { "aria-pressed": String(k === view.picked), onclick: () => { view.picked = k; render(); } }, k))),
        result && hero(group),
      ),
      view.error && el("div", { className: "notice" }, view.error),
      ...warnings(),
      result && table(groups),
      group && salesList(group),
      result?.rejected.length > 0 && skipped(result.rejected),
      links(),
      result && el("p", { className: "fine" },
        "US dollars, before shipping. Goldin and Fanatics Collect prices include the buyer's premium where it is reported. ",
        `Raw prices mix card conditions. Looked up ${new Date(result.fetchedAt).toLocaleString()}.`),
    ].filter(Boolean),
  );
}

function hero(group) {
  const s = suggest(group);
  const title = view.picked === "Raw" ? "raw (ungraded)" : view.picked;
  if (!s) {
    return el("div", { className: "hero" }, el("b", {}, `No ${title} sales found in the last 90 days`),
      el("p", {}, el("small", {}, "Pick another grade below, or tap Fix to loosen the search.")));
  }
  const cell = (label, d) =>
    el("div", {}, el("small", {}, label), el("b", {}, d ? usd(d.avg) : "–"), el("small", {}, d ? `${nSales(d.count)}, median ${usd(d.median)}` : "No sales"));
  const bySource = Object.entries(SOURCES)
    .map(([key, name]) => [name, group.rows.filter((r) => r.source === key && r.counted)])
    .filter(([, rows]) => rows.length);
  return el("div", {},
    el("div", { className: "hero" },
      el("small", {}, view.own === view.picked ? `Your card is ${title}. List it around` : `List ${title} around`),
      el("p", { className: "price" }, usd(s.price)),
      el("p", {}, `Average of ${nSales(s.count)} in the last ${s.days} days`, s.count > 1 ? `, from ${usd(s.low)} to ${usd(s.high)}` : ""),
      s.thin && el("p", {}, el("small", {}, "Few sales, so treat this as a rough guide."))),
    el("div", { className: "pair" }, cell("Last 30 days, average", group.d30), cell("Last 90 days, average", group.d90)),
    el("div", { className: "by-source" }, el("small", {}, "90-day average by marketplace"),
      bySource.map(([name, rows]) =>
        el("div", {}, el("span", {}, `${name} (${rows.length})`), el("b", {}, usd(rows.reduce((a, r) => a + r.price, 0) / rows.length))))));
}

function warnings() {
  const bad = view.result?.sources.filter((s) => !s.ok) ?? [];
  const partial = view.result?.sources.filter((s) => s.partialSince) ?? [];
  return [
    bad.length && el("div", { className: "notice" }, `Not included: ${bad.map((s) => `${s.label} (${s.error})`).join("; ")}`),
    partial.length && el("div", { className: "notice" },
      `This card sells so often that only the newest sales were read: ${partial.map((s) => `${s.label} back to ${day(s.partialSince)}`).join(", ")}. Averages cover that shorter period.`),
  ];
}

function table(groups) {
  const byKey = new Map(groups.map((g) => [g.key, g]));
  // Every whole PSA grade gets a row, even with no sales, so gaps are obvious.
  const psa = [...new Set([...PSA, ...groups.map((g) => g.key).filter((k) => k.startsWith("PSA "))])]
    .sort((a, b) => parseFloat(b.slice(4)) - parseFloat(a.slice(4)));
  const others = groups.map((g) => g.key).filter((k) => !k.startsWith("PSA ") && k !== "Raw");
  const cell = (d, trend) => (d
    ? el("span", {}, el("b", {}, usd(d.avg)), el("small", {}, nSales(d.count), trend))
    : el("span", { className: "none" }, "–"));
  const row = (key) => {
    const g = byKey.get(key);
    let trend = null;
    if (g?.d30?.count >= 3 && g.d90.count > g.d30.count) {
      const pct = Math.round((g.d30.avg / g.d90.avg - 1) * 100);
      if (pct) trend = el("span", { className: pct > 0 ? "up" : "down", title: "30-day average against 90-day average" }, ` ${pct > 0 ? "+" : "−"}${Math.abs(pct)}%`);
    }
    return el("button", { className: "cols", "aria-pressed": String(key === view.picked), onclick: () => { view.picked = key; render(); scrollTo({ top: 0, behavior: "smooth" }); } },
      el("b", {}, key), cell(g?.d30, trend), cell(g?.d90));
  };
  return el("section", {}, el("h2", {}, "Average sold price by grade"),
    el("div", { className: "table" },
      el("div", { className: "cols head" }, el("span", {}, "Grade"), el("span", {}, "30 days"), el("span", {}, "90 days")),
      [...psa, "Raw", ...others].map(row)));
}

function salesList(group) {
  const rows = group.rows.map((s) => {
    const toggle = el("input", { type: "checkbox", checked: s.counted, "aria-label": `Count the ${usd(s.price)} sale in the average`,
      onchange: (e) => { view.overrides.set(s.id, e.target.checked); const y = scrollY; render(); scrollTo(0, y); } });
    const meta = [SOURCES[s.source], day(s.date), s.auction && "auction", group.key === "Raw" && s.condition, s.outlier && "unusual price"];
    return el("div", { className: `sale${s.counted ? "" : " off"}` },
      el("label", {}, toggle),
      el("div", {},
        el("p", { className: "t" }, s.url ? el("a", { href: s.url, target: "_blank", rel: "noopener noreferrer" }, s.title) : s.title),
        el("small", {}, meta.filter(Boolean).join(" · "))),
      el("b", {}, usd(s.price)));
  });
  const box = el("div", { className: "table" }, rows.slice(0, 12));
  const rest = rows.slice(12);
  if (rest.length && !view.showAll) {
    box.append(el("button", { className: "cols", style: "display:block;text-align:center", onclick: () => { view.showAll = true; const y = scrollY; render(); scrollTo(0, y); } }, `Show ${rest.length} more`));
  } else box.append(...rest);
  return el("section", {}, el("h2", {}, `${group.key} sales`), el("p", {}, el("small", {}, "Untick a sale that isn't your card and the averages update.")), box);
}

const skipped = (list) =>
  el("details", {}, el("summary", {}, `${list.length} skipped as a different card or version`),
    el("div", { className: "table" }, list.slice(0, 50).map((s) =>
      el("div", { className: "sale", style: "padding-left:14px" },
        el("div", {}, el("p", { className: "t" }, s.title), el("small", {}, `${s.reason} · ${day(s.date)}`)), el("b", {}, usd(s.price))))));

function links() {
  if (view.demo) return null;
  const q = view.card.search_query;
  const graded = view.picked === "Raw" ? q : `${q} ${view.picked}`;
  const e = encodeURIComponent;
  const a = (href, text) => el("a", { href, target: "_blank", rel: "noopener noreferrer" }, text);
  return el("section", {}, el("h2", {}, "Check it yourself"), el("div", { className: "links" },
    a(`https://www.ebay.com/sch/i.html?_nkw=${e(graded)}&LH_Sold=1&LH_Complete=1&_sop=13`, "eBay sold"),
    a(`https://goldin.co/buy?search=${e(q)}`, "Goldin"),
    view.card.category !== "sports" && a(`https://www.tcgplayer.com/search/all/product?q=${e(q)}`, "TCGplayer")));
}

// ---------- fix the search ----------
function edit() {
  const d = $("edit");
  const f = d.querySelector("form").elements;
  const { card, thumb } = view;
  f.search_query.value = card.search_query;
  f.number.value = card.number ?? "";
  f.must_include.value = card.must_include.join(", ");
  f.must_exclude.value = card.must_exclude.join(", ");
  d.returnValue = "";
  d.showModal();
  d.addEventListener("close", () => {
    if (d.returnValue !== "ok") return;
    const list = (s) => s.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 20);
    lookUp({ ...card, search_query: f.search_query.value.trim(), number: f.number.value.trim() || null,
      must_include: list(f.must_include.value), must_exclude: list(f.must_exclude.value), confidence: "high" }, thumb);
  }, { once: true });
}

// ---------- recent ----------
const loadRecent = () => {
  try { return JSON.parse(localStorage.getItem(RECENT)) ?? []; } catch { return []; }
};
function remember() {
  const { card, thumb, result, picked } = view;
  const s = suggest(summarize(result.sales).find((g) => g.key === picked));
  const entry = { card, thumb, at: Date.now(), line: s ? `${picked} ${usd(s.price)}` : "No recent sales" };
  let list = [entry, ...loadRecent().filter((r) => r.card.search_query !== card.search_query)].slice(0, 20);
  while (list.length) {
    try { localStorage.setItem(RECENT, JSON.stringify(list)); break; } catch { list = list.slice(0, -1); }
  }
}
function goHome() {
  const list = loadRecent();
  $("setup").hidden = true;
  $("recent").replaceChildren(...(list.length ? [el("h2", {}, "Recent cards"), ...list.map((r) =>
    el("button", { className: "recent", onclick: () => lookUp(r.card, r.thumb) },
      r.thumb ? el("img", { src: r.thumb, alt: "" }) : el("i", { className: "blank" }),
      el("span", {}, el("b", {}, r.card.name || r.card.search_query), el("small", {}, `${r.line} on ${day(r.at)}`))))] : []));
  if (!status.identify || !status.prices) {
    const missing = [!status.identify && "ANTHROPIC_API_KEY (reads photos)", !status.prices && "COMPSAPI_API_KEY (sold prices)"].filter(Boolean);
    notice(`Setup isn't finished. Missing: ${missing.join(" and ")}. The README shows how to add them.`,
      el("button", { onclick: showDemo }, "See an example result"));
  }
  show("home");
}
async function showDemo() {
  const d = await (await fetch("/api/demo")).json();
  open({ card: d.card, result: d.result, thumb: null, demo: true });
}

$("snap").onclick = () => $("photo").click();
$("pick").onclick = () => $("library").click();
$("photo").onchange = (e) => fromPhoto(e.target);
$("library").onchange = (e) => fromPhoto(e.target);
$("search").onsubmit = (e) => {
  e.preventDefault();
  const q = $("q").value.trim();
  // A typed search could be any kind of card, so include TCGplayer.
  lookUp({ name: q, search_query: q, category: "tcg", number: null, must_include: [], must_exclude: [], slab: null, language: "English" }, null);
};

status = await fetch("/api/status").then((r) => r.json()).catch(() => ({ identify: true, prices: true }));
goHome();
