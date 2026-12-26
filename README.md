# Card Comps

Photograph a trading card and see what it has actually sold for: average prices for the last 30 and 90 days, for every PSA grade and raw, from eBay, Goldin, Fanatics Collect and TCGplayer.

It is a web app you open on your phone and can add to your home screen.

## What you need

| Key | What it does | Cost |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` from [platform.claude.com](https://platform.claude.com) | Reads the photo | Pay per photo |
| `COMPSAPI_API_KEY` from [compsapi.com](https://compsapi.com) | Sold prices | 100 requests a month free, then $9 a month for 5,000 (their listed prices, December 2026) |

One card uses about 4 to 7 CompsAPI requests, so the free plan covers roughly 14 to 25 cards a month and the $9 plan roughly 700 to 1,250. Looking the same card up again within six hours is normally free.

## Run it on your computer

Needs [Node.js](https://nodejs.org) 22.9 or newer.

```bash
npm install
cp .env.example .env     # then paste your two keys into .env
npm start
```

It prints an address for your phone, which works while both are on the same Wi-Fi. Without keys the app still opens and can show an example result with made-up numbers.

## Put it online

`render.yaml` sets it up on [Render](https://render.com): choose New, then Blueprint, pick this repository, and fill in the two keys and an `APP_PASSCODE` of your choice. The app asks for the passcode once per phone. It refuses to start in production without one, because anyone with the link could spend your quota.

On the phone, open the link and use Share, then Add to Home Screen.

## How the price is worked out

- **Suggested price:** the 30-day average when there are at least 3 sales, otherwise the 90-day average. An unslabbed card uses raw sales; a slabbed card uses its own grade.
- **Left out:** lots, reprints, other versions of the card, other card numbers, and slabs with no readable grade. They are listed under "skipped" with the reason.
- **Unusual prices:** once a grade has 4 or more sales, anything over 3 times or under a third of the median is unticked. You can tick it back on, or untick any sale that isn't your card.
- **Buyer's premium:** included for Goldin and Fanatics Collect where it is reported, so those show what the buyer paid, not what the seller received.
- **Best sellers:** eBay lookups stop after 480 sales. If a card sells faster than that, the app says how far back the figures go. Raise `EBAY_MAX_PAGES` to read more.

## Limits

- Prices come from CompsAPI, an independent service, not from eBay or the auction houses directly. eBay restricts its own sold-price data and TCGplayer isn't giving out new API access. Use the "Check it yourself" links before pricing anything expensive.
- Raw averages mix card conditions.
- Subtle parallels and edition stamps can be misread. The app flags cards it is unsure about, and Fix lets you correct the search.
- The default model, Claude Opus 5.6, requires Anthropic's 30-day data retention. Set `CLAUDE_MODEL` to use another. If it declines a photo, the request automatically falls back to another Claude model.

## Tests

`npm test`
