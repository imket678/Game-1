`opening_hours.mjs` is an unmodified copy of [opening_hours](https://github.com/opening-hours/opening_hours.js)
3.16.0 (LGPL-3.0-only), bundled with its `suncalc` dependency so the app needs no build step.
To rebuild it in an empty folder:

    npm init -y && npm i opening_hours esbuild
    npx esbuild node_modules/opening_hours/build/opening_hours.esm.mjs --bundle --minify --format=esm --charset=utf8 --outfile=opening_hours.mjs
