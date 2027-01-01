# Fixtures

Owner: `data`. Recorded on 31 December 2026 unless stated. **Recorded** = a real answer (cut as noted), **rebuilt** = real values put
back into the answer's shape, **synthetic** = made up. Tests never call live sources.

`web/sikkerhet`, `web/rart`, `ulovlig/`, `prototype/` and `historikk/` are written by `lag_web.py`, `pipeline/` by `pipeline/lag.py`
(both need `../inputs`, outside the repo). `web/normal/` is the pipeline's own output.

## kilder/ (raw answers)

| Path | What | Kind |
|---|---|---|
| `nve-gts/normal_*.json` | cells 1213199, 1283573, 28 Dec to 9 Jan | recorded |
| `nve-gts/storm_*.json`, `storm_rr3h.json` | cell 813108, January 2025: 115 mm in a day | recorded |
| `nve-gts/regn_pa_sno_*.json` | cell 1208329, March 2025: rain on deep snow | recorded |
| `nve-gts/dogn_{rr,tm}{,3h}.json` | cell 813108, January 2025, daily and 3-hourly: the 06 UTC day test | recorded |
| `nve-gts/rekkevidde_*.json` | 28 Dec to 14 Jan: how far each theme reaches, units, no-data values | recorded |
| `nve-gts/sea_500.json` | the batch error for one cell without data | recorded |
| `nve-gts/skarven_tm_gjenskapt.json` | -55.9 °C by Skarven and its sane neighbour, from the freeze | rebuilt |
| `varsom/normal_{region}_{1 nb, 2 en}.json`, `normal_hentet.json` | all ten regions, 30 Dec to 8 Jan, and when each was fetched | recorded, fields cut |
| `varsom/hoy_fare_*.json` | level 4: 3022 (2 to 5 March 2025), 3028 (25 to 27 February 2026). No level 5 in the two seasons scanned | recorded, fields cut |
| `varsom/hoydekode{2,3,4}_*.json` | real examples of `ExposedHeightFill` 2, 3 and 4 | recorded, fields cut |
| `regobs/sok_14_dogn.json` | 15 days of snow surface observations, allow-listed fields only | recorded, fields cut |
| `ecmwf/oper_00z_24h.index`, `enfo_00z_240h_ep.index` | index lines | recorded, lines cut |
| `ecmwf/grib/*.grib2` | the 18 fields, step 24, cropped to 62.5–64 N, 8.75–11 E | recorded, re-encoded |
| `ecmwf/liste_06z_oper.xml` | bucket listing of a 06z run (stops at 144 h) | recorded |
| `met/*.dods`, `*.das`, `meps_katalog.xml`, `locationforecast_snota.json` | OPeNDAP slices, attributes (MEPS: projection only), catalogue | recorded, cut |
| `stedsdata/*`, `fliser/*` | name register, OSRM, Wikidata, WCS (coverage list only), one steepness tile | recorded |
| `*/feil.json` | 500, 429, time-out, garbage, empty (and sea cell, 404, throttling, truncated) | `"opptak": true` = recorded body, else synthetic |

`Author`, free observation text, location names and nicknames are not stored.

## pipeline/ (what an offline run reads instead of the network)

The freeze of 31 December (NVE cells, ECMWF 00z run with a week of history), that run's ensemble spread and precipitation
probabilities (recorded live the same day; the freeze had none), the recorded Varsom and Regobs answers, and frozen copies of the two
place files (`merknad` removed). Places in both the freeze and the place files. Served by `pipeline/kilder/opptak.py` in the
sources' own shapes.

Terrain cells: `celler.npz` and `celler-index.<versjon>.bin` are the 400 real cells nearest Oppdal, cut from
`data-static/celler.npz` and the full index; `nve_celler.json.gz` their NVE series, recorded 1 January 2027 for the same
dates (the day before the freeze's first is null). `lag.py --celler` rebuilds all three. 09 UTC is not recorded, so offline ski hours are 12 UTC only. `nve.json.gz` keeps NVE's bad temperatures. `regobs.json.gz` is
`kilder/regobs/sok_14_dogn.json` packed (`lag.lag_regobs()` rebuilds it alone).

`arkiv/2026/` is the earlier forecast archive that an offline run reads for "Treffer vi?" (`SNOBOMS_LES_ARKIV` overrides it). It
is not a copy of branch `arkiv`: the offline pipeline wrote it on 1 January 2027 (`--arkiv`, clock as below, model 1-b7e6891b).
Frozen: a file in an archive is never rewritten, so don't rebuild it when the model changes. One day only; build cases with
more days in a test's own folder.

## web/normal/ (the pipeline on `pipeline/`, clock 2026-12-31T15:45:00Z; works as `SNOBOMS_DATA`)

    .venv/bin/python -m pipeline.kjor --ut tests/fixtures/web/normal --opptak tests/fixtures/pipeline --na 2026-12-31T15:45:00Z

The real model and real sources, `meta.fixture = true`, so a publish build refuses it. Approved places only, except that
`omrader.json` counts every place that isn't `avvist`. `profil/<id>.json` for each place. `celler.json`, `celler/<date>.bin` and `celler-index.<versjon>.bin` hold the 400 cells around Oppdal; live
data has no index there (the web's is in `web/public/terreng/`). Run the command again when the model, a source module or `pipeline/` changes:
`tests/py/test_kilder_kjor.py` fails until the two agree.

## web/sikkerhet/ (synthetic)

One place of each type (`tur`, `heis`, `bratt`) for level 1–5, tendency 1–5, not assessed, B-region, Sweden, `mangler` and the three
rule 5 cases. `rangering` is the expected ranking table. Region ids 91xx are invented. Test clock: **2026-12-31T12:00:00Z**.
`alder/meta-*.json` replace `meta.json` (same `kjort`): 11, 13, 29, 31 h, only Varsom old, never fetched, only met/regobs old.

## web/rart/ (synthetic)

`daarlig-overalt`, `ingen-sno`, `tre-meter`, `alt-null`, `nyttaar` (clock 2026-12-31T23:35Z: today in Oslo is 1 January, not index 0),
`aeoaa`, `ett-sted`. Each has `profil/<id>.json`. The synthetic sets (here and in `sikkerhet/`) have no `celler*`.

## ulovlig/ (must be rejected, one error each)

The part of the file name before the first `-` is the type:
`prognose` = Prognose, `meta` = Meta, `varsom` = VarsomFil, `obs` = ObsFil, `steder` = Sted[], `celler` = CellerMeta, `treff` = Treff.

## prototype/ and historikk/

Byte-for-byte copies from the freeze (checked against its `SHA256SUMS`): the parity target for the model, and the history with
observations (no observer names) for `check:modell`.
