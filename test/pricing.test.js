import assert from "node:assert/strict";
import { test } from "node:test";
import { parseGrade, rejectReason, sameNumber, suggest, summarize } from "../public/pricing.js";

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
