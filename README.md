# Card comps

Photograph a trading card, open its eBay sold listings, add screenshots, and get the average sold price for the last 30 and 90 days, by PSA grade and ungraded.

**Open it:** https://claude.ai/artifact/HGLLpLwBZi64YWSBaZbgy5 (private to its owner until shared)

It runs as a page inside Claude, so there are no API keys, no hosting and no separate bill. Reading a photo or screenshot uses the Claude plan of whoever has the page open and counts toward its usage limits. Typing in the card, pasting eBay text and adding sales by hand don't use Claude at all.

## Why screenshots

eBay shows 90 days of sold listings to people, but limits its sold-price API to approved partners and bans automated reading of its pages without permission. So you open the page and the app does the sums.

## How the price is worked out

- The suggested price is the 30-day average when there are at least 3 sales, otherwise the 90-day average.
- "Best offer accepted" sales are listed but not counted, because eBay's public page hides what was really paid. eBay's Product Research tool, free for sellers, does show it.
- With 4 or more sales in a grade, anything over 3 times or under a third of the median is unticked. You can tick it back on.
- Cards and prices are saved only in the browser you use.

## Files

`index.html`, `app.js` and `pricing.js` are the page. `npm test` checks the pricing logic.
