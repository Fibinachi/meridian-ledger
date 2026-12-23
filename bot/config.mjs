// Static configuration for Meridian Ledger. No secrets: the venue key is read from the
// environment by the runner and never enters the repository.
//
// Every number here is a design decision justified in NOTES.md by a measurement on
// 1,253 daily bars (2021-12-23 to 2026-12-21) over the same universe.

export const API_BASE = process.env.PREDICTED_API_URL || 'https://api.predicted.gg';
export const PRICE_BASE = process.env.PRICE_API_URL || 'https://query2.finance.yahoo.com';

// The universe. Large, liquid, sector-spread: the score at gamma = 10 rewards a diversified
// book far more than a concentrated one, because the variance penalty is per split.
export const UNIVERSE = ['SPY', 'QQQ', 'IWM', 'XLK', 'GLD', 'TLT', 'AAPL', 'MSFT', 'NVDA', 'XOM', 'JPM', 'XLV', 'XLP', 'XLE', 'KO', 'WMT'];

// The statistics window, in trading days. 252 was the best of 63 / 126 / 252 on the
// walk-forward table in NOTES.md; shorter windows chase noise and the mean estimate
// gets noisier exactly where the score is most sensitive to it.
export const LOOKBACK_DAYS = 252;

// The MPPM-optimal exposure. Expanding the scorer's own formula over one split,
//   score ~= 252*mu - 1260*(mu^2 + sigma^2)
// so for a given asset the exposure that maximises it is w* = mu / (10 * sigma^2).
// Beyond that the variance term grows quadratically and swamps the drift, which is
// why gamma = 10 punishes a loud book far harder than a quiet one.
export const RISK_AVERSION = 10;
export const MAX_NAME_WEIGHT = 0.15;

// Total gross exposure. The backtest's mean window score keeps rising with size but the
// 10th percentile falls 3x faster past 1.0 gross, and the final window is one draw, not
// the average. 0.75 was chosen at the knee: mean +0.082, p10 -0.754, 61% of windows
// positive, versus 1.25's +0.097 / -1.227. A split that loses 2.3% costs more score than
// a good split earns.
export const GROSS = 0.75;

// Rebalance only when a name is off target by this fraction of its own target weight.
// At 10 bps a side, churn is the cheapest way to lose a quiet edge.
export const REBALANCE_BAND = 0.35;

// How long before the close the book is put in place. The close print is the split boundary
// the scorer marks, so the orders go in inside this window and then the session is left
// alone: one rebalance per session is recorded in the state file, not one per poll.
export const REBALANCE_FALLBACK_MS = 30 * 60 * 1000;

// The race gates, with headroom. An invalid entry ranks below every valid one no matter
// how good its return was, so fills are cleared early rather than at the deadline.
export const MIN_WINDOW_FILLS = 14;
export const TAGGED_TARGET = 0.95;

// Risk. A split that loses 2.5% is cut before it can compound into the next one.
export const DAY_LOSS_STOP = 0.025;
export const MAX_DRAWDOWN_STOP = 0.08;

export const POLL_MS = 5 * 60 * 1000;
