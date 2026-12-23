// The allocation rule, in pure functions with no I/O, so it can be tested against an
// independent reference without a network or a venue.

import { RISK_AVERSION, MAX_NAME_WEIGHT, GROSS, REBALANCE_BAND, LOOKBACK_DAYS } from './config.mjs';

// Trailing mean and population standard deviation of simple daily returns.
export function trailingStats(closes, lookback = LOOKBACK_DAYS) {
  const n = Math.min(lookback, closes.length - 1);
  if (n < 30) return null;
  const start = closes.length - n;
  const rets = [];
  for (let i = start; i < closes.length; i += 1) {
    const prev = closes[i - 1];
    if (!(prev > 0)) return null;
    rets.push(closes[i] / prev - 1);
  }
  const mu = rets.reduce((a, b) => a + b, 0) / rets.length;
  let varSum = 0;
  for (const r of rets) varSum += (r - mu) ** 2;
  const sigma = Math.sqrt(varSum / rets.length);
  return { mu, sigma, n: rets.length };
}

// The per-name target. Long only: a negative expected return is not shorted, it is left
// alone, because the venue's short route costs the same 10 bps and the score at gamma = 10
// does not need the extra variance a short book adds to a trending market.
//
// w = mu / (gamma * sigma^2) is the exposure that maximises 252*mu - (gamma*252/2)*sigma^2
// for one asset, and it is clipped at MAX_NAME_WEIGHT because the mean estimate itself has
// error of order sigma/sqrt(n): at 252 bars that is ~6% of sigma, so an unclipped w would be
// noise-driven wherever sigma is small.
export function rawWeights(barsBySymbol, lookback = LOOKBACK_DAYS, maxNameWeight = MAX_NAME_WEIGHT) {
  const raw = new Map();
  for (const [symbol, bars] of barsBySymbol) {
    const closes = bars.map((b) => b.close);
    const st = trailingStats(closes, lookback);
    if (!st || !(st.sigma > 0) || !(st.mu > 0)) continue;
    raw.set(symbol, Math.min(st.mu / (RISK_AVERSION * st.sigma * st.sigma), maxNameWeight));
  }
  return raw;
}

// Normalise the raw weights to a total gross exposure. If nothing qualifies the book is
// flat, which is a legitimate answer: a flat split scores exactly par and par beats a loss.
export function targetWeights(barsBySymbol, gross = GROSS, lookback = LOOKBACK_DAYS, maxNameWeight = MAX_NAME_WEIGHT) {
  const raw = rawWeights(barsBySymbol, lookback, maxNameWeight);
  let total = 0;
  for (const w of raw.values()) total += w;
  const out = new Map();
  if (!(total > 0)) return out;
  for (const [symbol, w] of raw) out.set(symbol, (w * gross) / total);
  return out;
}

// Which names to trade, given what is held now. A name is traded when it is not held at all
// and should be, held and should not be, or held away from its target by more than the band
// as a fraction of that target.
export function rebalancePlan(target, heldQty, marks, equity, gross = GROSS) {
  const plan = [];
  const seen = new Set();
  for (const [symbol, weight] of target) {
    seen.add(symbol);
    const px = marks.get(symbol);
    if (!(px > 0) || !(equity > 0)) continue;
    const wantNotional = weight * equity;
    const haveNotional = (heldQty.get(symbol) || 0) * px;
    const band = Math.max(Math.abs(weight) * gross * equity * REBALANCE_BAND, 50);
    const delta = wantNotional - haveNotional;
    if (Math.abs(delta) > band) plan.push({ symbol, side: delta > 0 ? 'buy' : 'sell', notional: Math.abs(delta), target: wantNotional });
  }
  for (const [symbol, qty] of heldQty) {
    if (seen.has(symbol) || !(qty > 0)) continue;
    const px = marks.get(symbol);
    if (!(px > 0)) continue;
    plan.push({ symbol, side: 'sell', notional: qty * px, target: 0 });
  }
  // Largest trades first: if the session ends mid-plan the book is closer to target than
  // if the small corrections had gone first.
  plan.sort((a, b) => b.notional - a.notional);
  return plan;
}

// Split one desired notional into `n` tagged child orders. The fill gate counts fills, so a
// single name can carry several; splitting the notional rather than the size keeps the
// total exposure exactly what the rule asked for.
export function sliceNotional(notional, n) {
  const parts = [];
  if (!(notional > 0) || n < 1) return parts;
  const each = notional / n;
  for (let i = 0; i < n; i += 1) parts.push(each);
  return parts;
}
