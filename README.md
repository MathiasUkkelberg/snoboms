# Snøboms

Where the snow is good for ski touring and freeride in central Norway. Under construction.

Snøboms viser hvor snøen kan være god, ikke om det er trygt. Les varselet på [varsom.no](https://www.varsom.no/) og vurder selv.

## Development

Node 22.18 or newer (24 in CI) and Python 3.13.

```sh
python3.13 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
npm ci
npx playwright install chromium webkit
npm run check        # every gate for the current phase (scripts/porter.json)
npm run check:live   # the published page
npm run schema       # after a change in web/src/contracts.ts
```

`npm run build` is the publish build: it refuses test data and places that are not approved. `npm run build:test` allows
fixtures and writes to `dist-test/`. `SNOBOMS_DATA` points to the data folder (default `data/`).

## Forecast archive

Branch `arkiv` holds one forecast file per day, and "Treffer vi?" is counted from it. A terrain forecast in it is read with
the cell list of its version, so an old `web/public/terreng/celler-index.<version>.bin` is never deleted while an archive file
uses that version.

Data sources and licences: [CREDITS.md](CREDITS.md).
