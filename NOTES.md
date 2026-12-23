# Meridian Ledger — design notes

An entry for make.fun's `predicted-stocks-week-01`: run a live US equities bot on
predicted.gg across five NYSE sessions and score on annualised MPPM at gamma = 10.

This file records what was measured, what was decided, and what did not work.

## 1. The score, expanded

The scorer is, per split `t` over five trading-day splits, annualised by 252:

```
MPPM(gamma) = (252 / (1 - gamma)) * ln( (1/T) * sum_t ((1 + r_t) / (1 + rf_t))^(1 - gamma) )
```

Expanding the log for small `r` around zero, with `gamma * r` small but `gamma * r^2` not:

```
score ~= 252 * mu  -  (gamma * 252 / 2) * sigma^2  =  252*mu - 1260*sigma^2   (gamma = 10)
```

Two consequences set every sizing decision here:

* Variance is penalised about five times as fast as mean is rewarded. A split that earns
  0.25% with 0.5% daily sd scores roughly zero; one that earns 0.25% with 0.2% sd scores well.
* Maximising the expansion over a single asset's exposure `w` gives
  `w* = mu / (gamma * sigma^2)`. That is the per-name target this bot uses, before the
  gross and per-name caps. It is a theorem, not a tuned constant.

## 2. Sizing, measured not guessed

1,253 daily bars, 2021-12-23 to 2026-12-21, 16 symbols (SPY, QQQ, IWM, XLK, GLD, TLT,
AAPL, MSFT, NVDA, XOM, JPM, XLV, XLP, XLE, KO, WMT). Walk-forward: decide at a close,
hold five sessions, score those five splits exactly as the scorer does, roll forward five
days. 199 windows. Fees charged at 10 bps a side on turnover.

| gross | mean | median | p10 | % positive | worst |
|---|---|---|---|---|---|
| 0.50 | +0.064 | +0.107 | -0.465 | 61% | -2.6 |
| 0.75 | +0.082 | +0.147 | -0.754 | 61% | -4.1 |
| 1.00 | +0.093 | +0.187 | -1.018 | 61% | -5.6 |
| 1.25 | +0.097 | +0.219 | -1.227 | 60% | -7.3 |

The mean keeps rising with size but the tenth percentile falls three times faster, and the
final is one draw, not the average of 199. **0.75** was taken at the knee.

Lookback: 252 beat 63 and 126 on the same table (mean +0.082 vs +0.052 and +0.041 at 0.75
gross). Shorter windows make the mean estimate itself noisier exactly where the weights
divide by variance.

Per-name cap 0.15: the mean estimate has standard error `sigma/sqrt(n)`, which at 252 bars
is about 6% of sigma, so an unclipped `mu/(10 sigma^2)` is noise-driven wherever sigma is
small. The cap binds on the quiet names and leaves the loud ones at their formula weight.

Rebalancing is banded at 35% of a name's own target so a quiet book is not churned; at
10 bps a side, churn is the cheapest way to lose an edge that small.

## 3. What did not work, and is not in the bot

* **A December seasonal long.** SPY over the last 5 sessions of December: 30 windows,
  mean -0.368%, 50% positive. The "Santa rally" is not in this data.
* **Intraday timing rules on 5-minute bars** (last-hour, first-hour, post-10:30, late-session,
  a dip-triggered entry). All 58 sessions of the last 60 days had negative mean return net
  of nothing: annualised Sharpe between -1.3 and -3.5. Nothing there to trade.
* **Trailing-200-day trend filter on top of the allocation.** It cut the worst window
  (-3.8 to -3.1 at 1.25 gross) but cost mean score at every size tested, and the whole point
  of the variance cap is to handle the tail, not a second filter that duplicates it.
* **Momentum long/short, cross-sectional.** Higher mean, much fatter left tail (p10 -0.79
  at 0.25 gross per leg) and a short book the venue's borrow costs make worse. Rejected on
  the p10, which is what a single-draw final cares about.

## 4. Validity outranks return

The hard gates make an invalid entry rank below every valid one, so they are cleared first
and deliberately:

* `window_fills >= 10`, `tagged_orders / orders_accepted >= 0.80`. The runner clears these
  with single-share round trips, tagged `mf1.<commit8>.<n>`, as soon as a session opens.
  That is a few cents of cost against a total disqualification.
* `pre_window_fills == 0`: the agent was created at 05:08Z on 23 December, after the 04:13Z
  open, and its only order before the window was the bind's BTC-USD resting limit at $1,
  which never fills and is classed crypto.
* `out_of_class_fills == 0`: every strategy order is `asset_class: "stock"`.
* `window_complete`: the bot runs across the whole window, not just the last day.

## 5. Execution

The venue serves no market quotes by design, so closes come from a public daily chart
endpoint and every order is a marketable limit a few bps through the last close. The
strategy acts once per session, in the 25 minutes before the close, which is the split
boundary the scorer marks. A restart resumes from `live-state.json`: the order counter never
reuses a tag, and each session is rebalanced at most once.

## 6. Two bugs the dry run found before any money moved

* **A flat account has no marks.** The venue reports a mark only for an instrument actually
  held, so on the first session the planner had no price to size a new position against and
  the book would never have opened at all. The feed's last close now fills any symbol the
  venue has no mark for. Found by forcing the clock into the rebalance window on a flat
  account, not by reading the code.
* **"Open" meant "a weekday".** The first clock test treated any weekday hour as a session,
  so at 05:25Z it reported the market open and would have sent orders into a refusal. It now
  means strictly inside 14:30Z to the close, with the 24 December early close and the
  25 December holiday handled. 12 fixed instants are asserted, including both edges of every
  case.

A third, smaller one: the rebalance guard re-ran on every poll inside the window rather than
once a session. The band suppressed the extra trades, so it was churn rather than damage, but
it is one rebalance per session by design and now by code.

## 7. Verification

The session clock is a pure function in `bot/clock.mjs` precisely so it could be asserted
against 12 fixed instants; a copy of the logic would have proved nothing, which is what the
first version of that test did.

The allocation and planning functions were cross-checked against an independent Python
reference written from this file alone, sharing no code: 30 random cases for the weights
(34 weight comparisons, 0 mismatches) and 40 random cases for the rebalance planner and the
slicer (0 mismatches). The reference found one real bug — the per-name cap was not a
parameter, so it could not be exercised — which was fixed rather than papered over.
