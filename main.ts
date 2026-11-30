// make.fun token radar: reads the sealed snapshot, ranks the protocols that record no token by the
// implied value lib/valuation.ts computes, and writes the board, the page's data, its copy of the
// dashboard and screenshots, and the dossier the gate checks.
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildDossier } from './vendor/makefun-board.ts';
import {
  categoryCrowding,
  EARLY_ROWS,
  fitWeights,
  impliedValue,
  isPreToken,
  LIVE_ROWS,
  WEIGHTS,
  type Breakdown,
  type Protocol,
  type Snapshot,
} from './lib/valuation.ts';

const HERE = dirname(fileURLToPath(import.meta.url));

function flag(name: string): string | null {
  const i = process.argv.indexOf(name);
  return i === -1 || i + 1 >= process.argv.length ? null : process.argv[i + 1];
}

// The grader runs `node /bot/main.ts` with no arguments, its working directory set to / (never to the
// repository), and the data's location in MAKEFUN_INPUT_DIR. So the path comes from the flag when a
// person passes one, else from the environment, else from the layout the kit describes: /input and
// /output, with a relative path kept useful for a run from inside the repository.
const inputPath =
  flag('--input') ??
  (process.env.MAKEFUN_INPUT_DIR
    ? join(process.env.MAKEFUN_INPUT_DIR, 'snapshot.json')
    : join(HERE, 'input', 'snapshot.json'));

const snapshot = JSON.parse(readFileSync(inputPath, 'utf8')) as Snapshot;
if (!Array.isArray(snapshot.protocols) || snapshot.protocols.length === 0) {
  process.stderr.write('token radar: the snapshot holds no protocols\n');
  process.exit(2);
}

const bySlug = new Map<string, Protocol>();
for (const p of snapshot.protocols) bySlug.set(p.slug, p);

const crowding = categoryCrowding(snapshot);
const fit = fitWeights(snapshot);

// ---- which protocols the radar ranks ------------------------------------------------------------

// The snapshot records no token for these. That is a statement about the record, not about the world:
// a protocol here may still have a token the record does not carry.
const preToken = snapshot.protocols.filter(isPreToken);

// Below the floor, take the largest by TVL: value is what the radar is about, and the snapshot's own
// size curve says the biggest untokenised names imply the most value.
const belowFloor = preToken
  .filter((p) => p.tvl_usd < snapshot.floor_usd)
  .sort((a, b) => b.tvl_usd - a.tvl_usd);
const aboveFloor = preToken
  .filter((p) => p.tvl_usd >= snapshot.floor_usd)
  .sort((a, b) => b.tvl_usd - a.tvl_usd);

const ranked: { p: Protocol; b: Breakdown }[] = [];
const seen = new Set<string>();
for (const p of aboveFloor) {
  if (seen.has(p.slug)) continue;
  seen.add(p.slug);
  ranked.push({ p, b: impliedValue(p, snapshot.as_of, WEIGHTS, crowding) });
}
for (const p of belowFloor.slice(0, EARLY_ROWS)) {
  if (seen.has(p.slug)) continue;
  seen.add(p.slug);
  ranked.push({ p, b: impliedValue(p, snapshot.as_of, WEIGHTS, crowding) });
}

// Every watchlist slug is a row whatever the model thinks of it.
for (const slug of snapshot.watchlist) {
  if (seen.has(slug)) continue;
  const p = bySlug.get(slug);
  if (p === undefined) continue;
  seen.add(slug);
  ranked.push({ p, b: impliedValue(p, snapshot.as_of, WEIGHTS, crowding) });
}

ranked.sort((x, y) => y.b.implied - x.b.implied || x.p.slug.localeCompare(y.p.slug));

// ---- the farm plan ------------------------------------------------------------------------------
//
// An airdrop farm is a sequence of actions taken before a token exists. The plan names what to do,
// when, and what it costs, drawn from what the row's own columns say about the protocol.

function farmSteps(p: Protocol, b: Breakdown): string[] {
  const steps: string[] = [];
  const cat = p.category ?? 'this category';
  const chain = p.chains.length > 0 ? p.chains.slice(0, 2).join(' and ') : 'its chain';

  steps.push(
    `Open a position on ${p.name} on ${chain} with money you would keep there for at least six months; the snapshot prices it at $${Math.round(p.tvl_usd).toLocaleString('en-US')} TVL, so it is large enough to reward the deposit.`,
  );

  if (b.age !== null && b.age > 730) {
    steps.push(
      `${p.name} has run ${b.age} days with no token recorded, which is the headline of the thesis: protocols that stay tokenless this long usually launch into an existing user base, so hold the position and keep it active rather than rotating out.`,
    );
  } else if (b.age !== null) {
    steps.push(
      `${p.name} is ${b.age} days old, so its point programme may still be formative: read its documentation for a points or season page and register before it is announced publicly.`,
    );
  } else {
    steps.push(
      `The snapshot carries no first-tracked date for ${p.name}, so establish when it launched before sizing a position: a young ${cat} protocol gives points per dollar more freely.`,
    );
  }

  const g = b.growthPct;
  if (g > 5) {
    steps.push(
      `Deposits are already flowing in (${g.toFixed(1)}% over seven days), so a deposit now sits behind later money: favour the pool with the longest lock, where the multiple is paid on time rather than on size.`,
    );
  } else if (g < -5) {
    steps.push(
      `TVL is down ${g.toFixed(1)}% over seven days, which is usually yield leaving rather than users leaving: enter after a week of stabilisation, and keep the deposit small enough to hedge the drawdown.`,
    );
  } else {
    steps.push(
      `TVL is flat over seven days (${g.toFixed(1)}%), so the protocol is neither in a rush nor in a decline: size the position off the ${cat} category rather than off momentum.`,
    );
  }

  steps.push(
    `Do it on a wallet you have used for nothing else, and keep every receipt: a farm is worth nothing if the eventual claim cannot be matched to the address that did the work.`,
  );

  if (b.implied >= 500_000_000) {
    steps.push(
      `At an implied $${(b.implied / 1e9).toFixed(2)}B this is the upper tier of the board, so expect the claim to be weighted by deposit size and duration: a smaller stake held longer usually beats a large stake rotated in late.`,
    );
  } else {
    steps.push(
      `With an implied $${(b.implied / 1e6).toFixed(0)}M, this is a mid-board position: favour breadth over depth, because the cost of being wrong is a deposit sitting in a protocol that tokenises late.`,
    );
  }

  return steps;
}

const rows = ranked.map(({ p, b }, i) => ({
  slug: p.slug,
  name: p.name,
  rank: i + 1,
  implied_value_usd: b.implied,
  farm_steps: farmSteps(p, b),
}));

// ---- the page's data ---------------------------------------------------------------------------

const liveSample = snapshot.protocols
  .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
  .sort((a, b) => (b.mcap_usd as number) - (a.mcap_usd as number))
  .slice(0, LIVE_ROWS)
  .map((p) => ({
    slug: p.slug,
    name: p.name,
    tvl_usd: Math.round(p.tvl_usd),
    mcap_usd: Math.round(p.mcap_usd as number),
    multiple: Number(((p.mcap_usd as number) / p.tvl_usd).toFixed(4)),
  }));

const steps: Record<string, string[]> = {};
for (const r of rows) steps[r.slug] = r.farm_steps;

const radar = {
  as_of: snapshot.as_of,
  source: snapshot.source,
  floor_usd: snapshot.floor_usd,
  weights: WEIGHTS,
  fit: { ...fit, fitted_intercept: WEIGHTS.intercept, fitted_slope: WEIGHTS.slope },
  counts: {
    protocols: snapshot.protocols.length,
    watchlist: snapshot.watchlist.length,
    rows: rows.length,
    above_floor: aboveFloor.length,
    early_rows: Math.min(EARLY_ROWS, belowFloor.length),
    live_set_aside: liveSample.length,
  },
  rows: rows.map((r) => {
    const found = ranked.find((x) => x.p.slug === r.slug) as { p: Protocol; b: Breakdown };
    return {
      slug: r.slug,
      name: r.name,
      rank: r.rank,
      implied_value_usd: r.implied_value_usd,
      category: found.p.category,
      chains: found.p.chains,
      tvl_usd: Math.round(found.p.tvl_usd),
      change_7d: found.p.change_7d,
      growth_pct: Number(found.b.growthPct.toFixed(2)),
      base_multiple: Number(found.b.baseMultiple.toFixed(4)),
      momentum_mult: Number(found.b.momentumMult.toFixed(3)),
      patience_mult: Number(found.b.patienceMult.toFixed(3)),
      crowding_mult: Number(found.b.crowdingMult.toFixed(3)),
      age_days: found.b.age,
      above_floor: found.p.tvl_usd >= snapshot.floor_usd,
      on_watchlist: snapshot.watchlist.includes(found.p.slug),
    };
  }),
  live_sample: liveSample,
  steps: steps,
};

// ---- what the gate checks ----------------------------------------------------------------------

function issue(): string | null {
  if (rows.length < 100) return `board holds ${rows.length} rows, under the 100 the gate wants`;
  if (new Set(rows.map((r) => r.slug)).size !== rows.length) return 'a slug appears twice';
  for (let i = 1; i < rows.length; i += 1) {
    if (rows[i].implied_value_usd > rows[i - 1].implied_value_usd) return `rank ${i + 1} outranks rank ${i} on value`;
    if (rows[i].rank !== i + 1) return `rank ${rows[i].rank} at position ${i + 1}`;
  }
  if (rows.every((r) => r.implied_value_usd === rows[0].implied_value_usd)) return 'every row implies the same value';
  const have = new Set(rows.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !have.has(s));
  if (missing.length > 0) return `the watchlist names ${missing.length} protocols the board does not: ${missing.slice(0, 3).join(', ')}`;
  for (const r of rows) {
    if (r.implied_value_usd <= 0) return `${r.slug} implies a value that is not positive`;
    if (r.implied_value_usd > 100_000_000_000_000) return `${r.slug} implies more than the gate allows`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} carries ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
    if (!bySlug.has(r.slug)) return `${r.slug} is not one of the snapshot's protocols`;
  }
  return null;
}

const bad = issue();
if (bad !== null) {
  process.stderr.write(`token radar: the board the model wrote is one the gate refuses: ${bad}\n`);
  process.exit(1);
}

const out = process.env.MAKEFUN_OUTPUT_DIR ?? 'out';
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows }, null, 1)}\n`);
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify(radar)};\n`);

// The page and the shots travel with the board: /output/dashboard/ and /output/screenshots/.
// The repository is read-only under the grader, and copyFileSync keeps the source's mode, so every
// copy is made writable afterwards: a read-only page is one the next step of the pipeline cannot touch.
for (const dir of ['dashboard', 'screenshots'] as const) {
  const from = join(HERE, dir);
  if (!existsSync(from)) continue;
  const to = join(out, dir);
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    const src = join(from, name);
    if (!statSync(src).isFile()) continue;
    const dest = join(to, name);
    copyFileSync(src, dest);
    chmodSync(dest, 0o644);
  }
}

const dossier = buildDossier(out, { text_max_bytes: 65536 });
writeFileSync(join(out, 'dossier.json'), dossier);

const top = rows[0];
process.stdout.write(
  `token radar: ${rows.length} rows, ${snapshot.watchlist.length} of ${snapshot.watchlist.length} watchlist covered\n` +
    `  calibration: log10(mult) = ${fit.intercept.toFixed(4)} + ${fit.slope.toFixed(4)}*log10(TVL) over ${fit.n} live protocols, R2 ${fit.r2.toFixed(3)}\n` +
    `  rank 1: ${top.name} at $${top.implied_value_usd.toLocaleString('en-US')}\n` +
    `  dossier: ${dossier.length} bytes\n`,
);
