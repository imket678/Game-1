import assert from "node:assert/strict";
import { test } from "node:test";
import "../pricing.js";

const { cleanEstimates, cleanRows, fromConnector, links, parseGrade, parsePasted, rejectReason, sameNumber, searches, suggest, summarize } = globalThis.Comps;

const now = Date.parse("2026-12-26T00:00:00Z");
const sale = (id, price, daysAgo, extra = {}) => ({
  id, price, title: "Charizard 4/102 PSA 10", source: "ebay", grader: "PSA", grade: "10",
  date: new Date(now - daysAgo * 86_400_000).toISOString(), ...extra,
});

test("reads grades from titles without mistaking card numbers for grades", () => {
  assert.deepEqual(parseGrade("Charizard 4/102 PSA 10 GEM"), { grader: "PSA", grade: "10" });
  assert.deepEqual(parseGrade("PSA GEM MT 10 Luka Doncic"), { grader: "PSA", grade: "10" });
  assert.deepEqual(parseGrade("BGS 9.5 Umbreon"), { grader: "BGS", grade: "9.5" });
  assert.deepEqual(parseGrade("PSA9 Pikachu"), { grader: "PSA", grade: "9" });
  assert.equal(parseGrade("PSA Charizard 4/102"), null);
  assert.equal(parseGrade("PSA 4/102 Charizard"), null);
  assert.equal(parseGrade("Charizard raw, PSA 10 candidate"), null);
});

test("card numbers compare across formats", () => {
  assert.equal(sameNumber("4/102", "004/102"), true);
  assert.equal(sameNumber("4/102", "#4"), true);
  assert.equal(sameNumber("4/102", "4/130"), false);
  assert.equal(sameNumber("4/102", null), null);
});

test("rejects other versions, lots and other numbers", () => {
  const card = { number: "4/102", must_include: [], must_exclude: ["1st edition", "auto"] };
  assert.equal(rejectReason({ title: "Charizard 4/102 Holo" }, card), null);
  assert.match(rejectReason({ title: "Charizard 1ST-EDITION 4/102" }, card), /version/);
  assert.equal(rejectReason({ title: "Charizard automatic 4/102" }, card), null, "whole words only");
  assert.match(rejectReason({ title: "Charizard 4/102 lot of 3" }, card), /Lot/);
  assert.match(rejectReason({ title: "Charizard", number: "5/102" }, card), /number/);
  assert.match(rejectReason({ title: "Doncic Prizm" }, { must_include: ["silver"] }), /silver/);
});

test("averages 30 and 90 days separately and ignores older sales", () => {
  const [g] = summarize([sale("a", 100, 5), sale("b", 200, 20), sale("c", 300, 60), sale("d", 900, 120)], { now });
  assert.equal(g.d30.avg, 150);
  assert.equal(g.d90.avg, 200);
  assert.equal(g.d90.count, 3);
  assert.equal(suggest(g).days, 90, "two sales in 30 days is too few");
});

test("drops wild prices unless the person ticks them back on", () => {
  const list = [sale("a", 100, 1), sale("b", 110, 2), sale("c", 90, 3), sale("d", 5, 4), sale("e", 100, 5)];
  assert.equal(summarize(list, { now })[0].d90.avg, 100);
  assert.equal(summarize(list, { now, overrides: new Map([["d", true]]) })[0].d90.count, 5);
  assert.equal(summarize(list, { now, overrides: new Map([["a", false]]) })[0].d90.count, 3);
});

test("orders PSA high to low, then raw, then other graders", () => {
  const list = [sale("a", 1, 1, { grade: "9" }), sale("b", 1, 1, { grader: null, grade: null }), sale("c", 1, 1, { grader: "BGS" }), sale("d", 1, 1)];
  assert.deepEqual(summarize(list, { now }).map((g) => g.key), ["PSA 10", "PSA 9", "Raw", "BGS 10"]);
});

test("screenshot rows are checked, and hidden Best Offer prices don't count", () => {
  const rows = [
    { title: "Charizard 4/102 PSA 9", price: "$1,250.00", date: "2026-12-20", currency: "USD" },
    { title: "Charizard 4/102", price: 900, date: "2026-12-19", grader: "PSA", grade: "9", best_offer: true },
    { title: "Charizard", price: 900, date: "2026-01-01" },
    { title: "Charizard", price: 900, date: "2027-03-01" },
    { title: "Charizard", price: 900, date: "2026-12-01", currency: "GBP" },
    { title: "Charizard", price: "n/a", date: "2026-12-01" },
    null,
  ];
  const { sales, dropped } = cleanRows(rows, now);
  assert.equal(dropped, 5);
  const [g] = summarize(sales, { now });
  assert.equal(g.key, "PSA 9");
  assert.equal(g.rows.length, 2);
  assert.equal(g.d90.avg, 1250);
  assert.equal(cleanRows("nonsense").sales.length, 0);
});

test("reads pasted eBay text", () => {
  const text = `Results
Sold  Dec 20, 2026
New Listing1999 Pokemon Charizard 4/102 PSA 9Opens in a new window or tab
Graded - PSA 9
$1,250.00
or Best Offer
Sold  Dec 18, 2026
Charizard 4/102 Holo PSA 8 Opens in a new window or tab
$700.00
Best offer accepted
+$5.00 delivery
Sold  Dec 2, 2026
Pick your Pokemon card list
$1.00 to $50.00`;
  const rows = parsePasted(text);
  assert.deepEqual(rows.map((r) => [r.price, r.date, r.best_offer]), [["1,250.00", "2026-12-20", false], ["700.00", "2026-12-18", true]]);
  assert.equal(rows[0].title, "1999 Pokemon Charizard 4/102 PSA 9");
});

test("eBay links ask for sold listings of the right grade", () => {
  const card = { query: "Charizard 4/102", must_exclude: ["shadowless", "1st edition"] };
  const q = (g) => new URL(links(card, g, now).sold).searchParams;
  assert.equal(q("PSA 10").get("_nkw"), "Charizard 4/102 PSA 10 -shadowless");
  assert.equal(q("Raw").get("_nkw"), "Charizard 4/102 -PSA -BGS -CGC -SGC -shadowless");
  assert.equal(q("Raw").get("LH_Sold"), "1");
});

test("connector rows use the accepted offer when known, and don't count it when hidden", () => {
  const items = [
    { title: "Charizard 4/102 PSA 9", soldPrice: "1000.00", currency: "USD", soldDate: "2026-12-20", bestOfferAccepted: true, acceptedOfferPrice: "800.00", url: "https://www.ebay.com/itm/1" },
    { title: "Charizard 4/102 PSA 9 mint", soldPrice: "1000.00", currency: "USD", soldDate: "2026-12-19T10:00:00Z", bestOfferAccepted: true, url: "javascript:alert(1)" },
  ];
  const { sales } = cleanRows(fromConnector({ items }), now);
  assert.deepEqual(sales.map((s) => [s.price, s.hiddenOffer, s.url]), [[800, false, "https://www.ebay.com/itm/1"], [1000, true, null]]);
  assert.deepEqual(fromConnector({ error: "x" }), []);
});

test("searches cover PSA, raw and another grader when the card has one", () => {
  assert.deepEqual(searches({ query: "Luka 280", own: "Raw" }), ["Luka 280 PSA", "Luka 280 -PSA -BGS -CGC -SGC"]);
  assert.equal(searches({ query: "Luka 280", own: "BGS 9.5" })[2], "Luka 280 BGS");
});

test("web estimates need a grade, price and link, and old ones are marked", () => {
  const rows = cleanEstimates([
    { grade: "Raw", price: 70, date: "2026-12-08", kind: "sale", source: "A", url: "https://a.com" },
    { grade: "PSA 10", price: "$1,100", date: "2025-07-08", kind: "sale", url: "https://a.com/x" },
    { grade: "PSA 9", price: 100, url: "javascript:alert(1)" },
    { grade: "PSA 8", url: "https://a.com" },
  ], now);
  assert.deepEqual(rows.map((r) => [r.grade, r.price, r.old]), [["PSA 10", 1100, true], ["Raw", 70, false]]);
});
