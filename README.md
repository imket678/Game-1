# Card comps

Drop in or take a photo of a trading card and get the average sold price for the last 30 and 90 days, by PSA grade and ungraded.

**Open it:** https://claude.ai/artifact/HGLLpLwBZi64YWSBaZbgy5 (private to its owner until shared)

It runs as a page inside Claude, so there are no API keys, no hosting and no separate bill. Reading a photo or screenshot uses the Claude plan of whoever has the page open and counts toward its usage limits. Typing in the card, pasting eBay text and adding sales by hand don't use Claude at all.

## Where the prices come from

A web page can't read eBay itself: eBay limits its sold-price API to approved partners and bans automated reading of its pages without permission. The page tries these in order:

1. **CompSniper**, an independent service, through a connector on your Claude account (`https://mcp.compsniper.com/mcp`, named exactly `CompSniper`). Its free plan has 100 lookups a month. A card uses 2, or 3 if it's in another grader's slab. Repeats within 6 hours may be reused.
2. **Claude searching the web**, when CompSniper isn't connected or has run out. These are estimates with a source and date, shown apart from the averages and never mixed in.
3. **You**, under "Check on eBay or add sales yourself": screenshots, pasted text or typed sales.

## How the price is worked out

- The suggested price is the 30-day average when there are at least 3 sales, otherwise the 90-day average.
- "Best offer accepted" sales are listed but not counted, unless the real price is known, because eBay's public page hides what was paid. eBay's Product Research tool, free for sellers, does show it.
- With 4 or more sales in a grade, anything over 3 times or under a third of the median is unticked. You can tick it back on.
- Cards and prices are saved only in the browser you use.

## Files

`index.html`, `app.js` and `pricing.js` are the page. `npm test` checks the pricing logic.
