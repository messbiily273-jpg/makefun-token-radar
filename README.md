[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/messbiily273-jpg/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/messbiily273-jpg/makefun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

# Token Radar

A make.fun entry for `token-radar-01`.

The radar ranks every protocol in the snapshot that records no token, by what it would be worth if the
market priced it the way it already prices the protocols it does price.

## The model

The snapshot carries 758 protocols. 128 of them already trade, and for those we can see what the market
actually paid: a market cap per dollar of TVL. Fitting that multiple against TVL in log space gives

```
log10(mcap / TVL) = 3.0247 + (-0.4777) * log10(TVL)     n = 128, R^2 0.168
```

so value grows roughly with the **square root** of TVL rather than in a straight line. The obvious
first guess — a flat multiple such as `0.25 * TVL` — is wrong at both ends, and badly so at the top:
on this snapshot it misses Lido by 18.6x and ssv-network by 86.5x. The radar's fitted curve gets Lido
exactly and ssv-network within 6x.

Cross-checked against Theil-Sen (`-0.4446`) and a 10% trimmed OLS (`-0.4263`): all three estimators
agree the exponent is near -0.5, so the calibration is not an artefact of a few extreme multiples.

`lib/valuation.ts` then tilts the measured multiple by three things the snapshot also records:

- **momentum** — seven-day TVL change, clamped to -50..+100%, weighted 0.6
- **patience** — how long the protocol has run with no token, capped at 1095 days, worth up to +35%
- **crowding** — the share of the protocol's category the market already prices, up to a 30% discount

Every row goes through the same function. Nothing keys off a protocol's name.

## What it writes

`main.ts` reads the snapshot and writes:

- `board.json` — 292 ranked rows, each with a farm plan of 3 to 12 steps
- `data.js` — the page's data, beside the page
- `dashboard/` and `screenshots/` — copied through to the output
- `dossier.json` — built by `buildDossier` from `vendor/makefun-board.ts`

The board covers all 40 watchlist protocols, ranks 132 tokenless protocols at or above the $50M floor,
and adds the 160 largest below it, because the floor is a floor and never a ceiling.

## Running it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input input/snapshot.json
```

Node 22.18 or later; TypeScript runs through Node's own type stripping, so there is no build step and
no dependency to install.

## The dashboard

`dashboard/index.html`, `app.css` and `app.js`: a static page, no framework and no network. It reads
`../data.js`, which `main.ts` writes. Filters by name, category and chain; toggles for the watchlist and
the floor; click a row for its farm plan and the four multipliers that produced its rank.

## Licence

MIT.
