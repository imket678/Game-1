import assert from "node:assert/strict";
import { test } from "node:test";
import { CompsAPI } from "compsapi";
import { findSales, toSale } from "../lib/sales.js";

const now = Date.now();
const ago = (d) => new Date(now - d * 86_400_000).toISOString();
const card = (over = {}) => ({ search_query: "Charizard 4/102", number: "4/102", category: "tcg", must_include: [], must_exclude: ["1st edition"], slab: null, ...over });

// The real client over a fake network, so the actual request parameters are checked.
function stub(answer) {
  const calls = [];
  const client = new CompsAPI({
    apiKey: "test", maxRetries: 0,
    fetch: async (url) => {
      const p = Object.fromEntries(new URL(url).searchParams);
      calls.push(p);
      const [status, body] = answer(p);
      return new Response(JSON.stringify(body), { status });
    },
  });
  return { client, calls };
}

test("Goldin uses the price with buyer's premium", () => {
  const s = toSale({ item_id: "1", title: "Charizard PSA 10", last_sold: ago(1), price: 1000, raw: { price_incl_bp: 1220 } }, "goldin");
  assert.equal(s.price, 1220);
  assert.equal(s.grade, "10");
});

test("a slab with no readable grade is never treated as raw", () => {
  assert.equal(toSale({ item_id: "1", title: "Charizard", last_sold: ago(1), price: 5, card: { graded: true, grader: "PSA" } }, "ebay").unreadable, true);
  assert.equal(toSale({ item_id: "1", title: "Charizard", last_sold: ago(1), price: 5 }, "ebay").unreadable, false);
  assert.equal(toSale({ item_id: "1", title: "Charizard", last_sold: ago(1), price: null }, "ebay"), null);
});

test("queries every marketplace, merges, filters and survives one failing", async () => {
  const { client, calls } = stub((p) => {
    if (p.source === "fanatics") return [500, { error: "down" }];
    if (p.source === "goldin") return [200, { ok: true, items: [{ item_id: "g", title: "Charizard PSA 10", last_sold: ago(3), price: 900 }] }];
    if (p.source === "tcgplayer") return [200, { ok: true, items: [{ item_id: "t", title: "Charizard", last_sold: ago(3), price: 80, card: { card_number: "004/102" }, condition: "Near Mint" }] }];
    if (p.grader === "PSA") return [200, { ok: true, items: [
      { item_id: "e1", title: "Charizard 4/102 PSA 9", last_sold: ago(3), price: 300, card: { graded: true, grader: "PSA", grade: "9" } },
      { item_id: "e2", title: "Charizard 1st Edition 4/102 PSA 9", last_sold: ago(3), price: 9000, card: { graded: true, grader: "PSA", grade: "9" } },
      { item_id: "e3", title: "Charizard 4/102 PSA 9", last_sold: ago(200), price: 1, card: { graded: true, grader: "PSA", grade: "9" } },
    ] }];
    return [200, { ok: true, items: [] }];
  });
  const r = await findSales(card(), { client, now });
  assert.deepEqual(r.sales.map((s) => s.id.split(":")[1]).sort(), ["e1", "g", "t"]);
  assert.equal(r.rejected.length, 1);
  assert.deepEqual(r.sources.filter((s) => !s.ok).map((s) => s.source), ["fanatics"]);
  assert.equal(calls.length, 5);
  assert.ok(calls.every((c) => c.days === "90" && c.q === "Charizard 4/102"));
  assert.ok(calls.some((c) => c.source === "ebay" && c.graded === "false"));
});

test("reports when a busy card's history is cut short; caches good lookups", async () => {
  const { client, calls } = stub((p) => [200, { ok: true, next_page: p.grader === "PSA", items: [{ item_id: `${p.source}${p.page}`, title: "Doncic PSA 10", last_sold: ago(Number(p.page)), price: 10 }] }]);
  const c = card({ search_query: "Doncic 280", number: null, category: "sports" });
  const r = await findSales(c, { client, now });
  assert.equal(r.sources[0].partialSince, ago(2));
  assert.equal(r.sources[1].partialSince, null);
  assert.ok(!calls.some((x) => x.source === "tcgplayer"), "sports cards skip TCGplayer");
  const n = calls.length;
  await findSales(c, { client, now });
  assert.equal(calls.length, n);
});
