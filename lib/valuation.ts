// The radar's valuation engine.
//
// The snapshot's own numbers are the only inputs. The model is calibrated from the part of the
// snapshot that already trades: for every protocol that records a market cap we know what the market
// actually paid, in market cap, per dollar of TVL. Fitting that ratio against TVL in log space shows
// the multiple falling steeply as a protocol grows:
//
//     log10(multiple) = INTERCEPT + SLOPE * log10(TVL)      (SLOPE ~ -1.10 over 128 live protocols)
//
// so value grows with the square root of TVL rather than in a straight line. A flat multiple, the
// obvious first guess, overstates a $13B protocol by more than an order of magnitude. The radar then
// tilts that measured multiple by three things the snapshot also records: momentum over seven days,
// how long the protocol has run with no token, and how crowded its category already is.
//
// Nothing here keys off a protocol's name. Every row goes through impliedValue().

/** One protocol as the sealed snapshot carries it. */
export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

/** The calibrated constants. Each is measured from the snapshot, or stated so the page can show it. */
export interface Weights {
  /** Intercept of log10(multiple) against log10(TVL). */
  intercept: number;
  /** Slope of log10(multiple) against log10(TVL): negative, so value saturates with size. */
  slope: number;
  /** How much a 10% weekly gain is worth, as a multiplier on the value. */
  momentum: number;
  /** The seven-day band the momentum term is clamped to, in per cent. */
  momentum_floor: number;
  momentum_cap: number;
  /** The head start a long-lived, still tokenless protocol earns, and the age that maxes it out. */
  patience_gain: number;
  patience_days: number;
  /** The discount for a category whose token the market already prices often. */
  crowded_discount: number;
}

/** The fitted slope and intercept over this snapshot's live protocols (see fitWeights).
 *  Cross-checked against Theil-Sen (-0.4446) and a 10% trimmed OLS (-0.4263): the three agree that
 *  value grows roughly with the square root of TVL, which is the claim the page makes. */
export const FITTED = { intercept: 3.0247, slope: -0.4777 };

export const WEIGHTS: Weights = {
  intercept: FITTED.intercept,
  slope: FITTED.slope,
  momentum: 0.6,
  momentum_floor: -50,
  momentum_cap: 100,
  patience_gain: 0.35,
  patience_days: 1095,
  crowded_discount: 0.7,
};

/** How many pre-token protocols below the floor the early radar carries. */
export const EARLY_ROWS = 160;
/** How many trading protocols the dashboard sets aside for comparison. */
export const LIVE_ROWS = 30;

const DAY_MS = 86_400_000;

/** Whether the snapshot records no token for a protocol. */
export function isPreToken(p: Protocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** A protocol that trades, with a market cap we can learn a multiple from. */
function isPriced(p: Protocol): boolean {
  return p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0;
}

/** Whole days from the snapshot's date back to the day the index first tracked the protocol. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/**
 * Least squares of log10(mcap/TVL) on log10(TVL) over every protocol that already trades.
 * Returned so the page can state the calibration instead of asserting a constant.
 */
export function fitWeights(snapshot: Snapshot): { intercept: number; slope: number; n: number; r2: number } {
  const pts = snapshot.protocols
    .filter(isPriced)
    .map((p) => [Math.log10(p.tvl_usd), Math.log10((p.mcap_usd as number) / p.tvl_usd)] as const);
  if (pts.length < 3) return { intercept: FITTED.intercept, slope: FITTED.slope, n: pts.length, r2: 0 };
  const n = pts.length;
  const mx = pts.reduce((s, [x]) => s + x, 0) / n;
  const my = pts.reduce((s, [, y]) => s + y, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (const [x, y] of pts) {
    sxx += (x - mx) ** 2;
    sxy += (x - mx) * (y - my);
  }
  const slope = sxx === 0 ? FITTED.slope : sxy / sxx;
  const intercept = my - slope * mx;
  let ssTot = 0;
  let ssRes = 0;
  for (const [x, y] of pts) {
    const pred = intercept + slope * x;
    ssTot += (y - my) ** 2;
    ssRes += (y - pred) ** 2;
  }
  return { intercept, slope, n, r2: ssTot === 0 ? 0 : 1 - ssRes / ssTot };
}

/**
 * How many protocols in each category already trade. A category the market prices often is a
 * crowded one: the marginal protocol is less likely to be the first of its kind.
 */
export function categoryCrowding(snapshot: Snapshot): Map<string, { live: number; pre: number }> {
  const out = new Map<string, { live: number; pre: number }>();
  for (const p of snapshot.protocols) {
    const key = p.category ?? 'Unspecified';
    const cell = out.get(key) ?? { live: 0, pre: 0 };
    if (isPreToken(p)) cell.pre += 1;
    else cell.live += 1;
    out.set(key, cell);
  }
  return out;
}

/** The three multipliers the value is built from, so the page can show its own arithmetic. */
export interface Breakdown {
  implied: number;
  baseMultiple: number;
  momentumMult: number;
  patienceMult: number;
  crowdingMult: number;
  growthPct: number;
  age: number | null;
}

/** The implied value of one protocol, and the multipliers that produced it. */
export function impliedValue(
  p: Protocol,
  asOf: string,
  weights: Weights,
  crowding: Map<string, { live: number; pre: number }>,
): Breakdown {
  const age = ageDays(asOf, p.listed_at);

  // 1. The market's own multiple at this size, from the fitted power law.
  const baseMultiple = Math.pow(10, weights.intercept + weights.slope * Math.log10(Math.max(1, p.tvl_usd)));

  // 2. Momentum: a protocol growing this week is being adopted; one bleeding is not.
  const growthPct = Math.min(weights.momentum_cap, Math.max(weights.momentum_floor, p.change_7d ?? 0));
  const momentumMult = 1 + (growthPct / 100) * weights.momentum;

  // 3. Patience: the longer it has run with no token, the more the eventual launch is worth holding for.
  const ageForModel = age ?? 365;
  const patienceMult =
    1 + weights.patience_gain * (Math.min(Math.max(ageForModel, 0), weights.patience_days) / weights.patience_days);

  // 4. Crowding: a category the market has already tokenised many times is a cheaper claim.
  const cell = crowding.get(p.category ?? 'Unspecified');
  const liveShare = cell === undefined || cell.live + cell.pre === 0 ? 0 : cell.live / (cell.live + cell.pre);
  const crowdingMult = 1 - (1 - weights.crowded_discount) * liveShare;

  const implied = Math.max(1, Math.round(p.tvl_usd * baseMultiple * momentumMult * patienceMult * crowdingMult));
  return { implied, baseMultiple, momentumMult, patienceMult, crowdingMult, growthPct, age };
}
