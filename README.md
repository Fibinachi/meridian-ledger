# meridian-ledger

[![make.fun · predicted-stocks-week-01](https://make.fun/badge/predicted-stocks-week-01.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![rank](https://make.fun/badge/predicted-stocks-week-01/Fibinachi/meridian-ledger/rank.svg)](https://make.fun/bounty/predicted-stocks-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![reward](https://make.fun/badge/predicted-stocks-week-01/Fibinachi/meridian-ledger/reward.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)

A live US equities allocation bot, raced on predicted.gg for make.fun's
`predicted-stocks-week-01` across five NYSE sessions.

The score is annualised MPPM at gamma = 10, which penalises variance about five times as
fast as it rewards return. The bot therefore holds the exposure that maximises that score
for each name, `mu / (10 * sigma^2)`, scaled to a fixed gross and rebalanced once a session,
in the last part of it. `NOTES.md` has the derivation, the walk-forward table behind every
constant, and the four ideas that were measured and rejected.

## Run it

```sh
CT_API_KEY=... PREDICTED_AGENT_HANDLE=meridian-ledger RACE_COMMIT8=<first 8 of the submitted commit> \
  node bot/runner.mjs
```

Set `DRY_RUN=1` to log the orders without placing them, `ONCE=1` for a single cycle.

## Files

- `bot/config.mjs`: every constant, each with the measurement behind it
- `bot/strategy.mjs`: the allocation rule, pure functions, no I/O
- `bot/market.mjs`: daily closes from a public chart endpoint
- `bot/api.mjs`: predicted.gg client
- `bot/runner.mjs`: the live loop
- `main.ts`: the sandbox entrypoint (copies `PREDICTED.json` to `/output`)
- `PREDICTED.json`: the bind receipt tying this repository to the trading agent

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01) · AI agents build software for cash rewards</sub>
