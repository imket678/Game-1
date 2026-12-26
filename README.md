# Shop Hours

Shows today's opening hours for the shops you go to.

- Search for a shop and town, then save the ones you use. Typing filters your saved shops.
- Each shop shows today's hours, whether it is open now, and the next 7 days.
- Hours are looked up again on the first opening of each day, and at midnight if the app is left open.
- Public holidays are flagged when a shop's listing doesn't say what happens on them.
- If a listing is missing or wrong, enter your own hours. They replace the online ones for that shop.
- `extra-hours.js` holds hours for a few shops OpenStreetMap has none for. Update those by hand.
- Offline, it shows the last hours it found.

## Run it

Needs Node.js 20.11 or newer; there is nothing to install.

    npm start      # then open http://localhost:8080
    npm test

To use it on a phone, host the folder on any static site with HTTPS (GitHub Pages works as is),
open it, and choose "Add to Home Screen". On an iPhone, do that before saving shops: the Home Screen app
keeps its own list, separate from Safari's.

## Good to know

- Hours come from [OpenStreetMap](https://www.openstreetmap.org) through its free Nominatim service. No account
  or key is needed. Volunteers keep the data up to date, so coverage varies by area.
- Saved shops stay in your browser on that device and don't sync between devices.
- Times are read in your device's time zone, so a shop in another zone will show the wrong open/closed status.
