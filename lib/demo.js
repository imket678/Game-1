// Made-up data so the app can be tried without keys. The card does not exist.
export function demo(now = Date.now()) {
  const card = {
    is_card: true, category: "tcg", name: "Sample Dragon", year: "1999", set: "Demo Set", number: "7/99",
    variant: "Holo", language: "English", slab: null, search_query: "Sample Dragon 7/99",
    must_include: [], must_exclude: ["1st edition"], confidence: "high", note: null,
  };
  const base = { "PSA 10": 2400, "PSA 9": 620, "PSA 8": 310, "PSA 7": 205, "PSA 6": 150, "PSA 5": 118, "PSA 4": 96, "PSA 3": 78, "PSA 2": 60, "PSA 1": 48, Raw: 85 };
  const counts = { "PSA 10": 9, "PSA 9": 16, "PSA 8": 14, "PSA 7": 9, "PSA 6": 7, "PSA 5": 5, "PSA 4": 3, "PSA 3": 2, "PSA 2": 1, "PSA 1": 2, Raw: 22 };
  const sales = [];
  for (const [key, price] of Object.entries(base)) {
    for (let i = 0; i < counts[key]; i++) {
      const wobble = 1 + Math.sin(i * 2.3 + price) * 0.12 - i * 0.004;
      const [grader, grade] = key === "Raw" ? [null, null] : key.split(" ");
      const source = key === "PSA 10" && i % 4 === 1 ? "goldin" : key === "Raw" && i % 2 ? "tcgplayer" : i % 5 === 3 ? "fanatics" : "ebay";
      sales.push({
        id: `demo:${key}:${i}`, source, title: `1999 Sample Dragon Holo 7/99 ${key === "Raw" ? "NM" : key}`,
        date: new Date(now - ((i * 83) / counts[key] + 1) * 86_400_000).toISOString(),
        price: Math.round(price * wobble * 100) / 100, url: null, grader, grade,
        condition: key === "Raw" ? "Near Mint" : null, auction: source === "goldin",
      });
    }
  }
  sales[4].price = 199; // a mismatched listing, to show outlier handling
  return {
    demo: true, card,
    result: {
      sales,
      rejected: [{ title: "1999 Sample Dragon 1st Edition 7/99 PSA 9", price: 4100, date: new Date(now - 9e8).toISOString(), source: "ebay", grade: "PSA 9", reason: "Different version (“1st edition”)" }],
      sources: ["ebay", "goldin", "fanatics", "tcgplayer"].map((s) => ({ source: s, label: s, ok: true, partialSince: null })),
      fetchedAt: new Date(now).toISOString(),
    },
  };
}
