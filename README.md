# Stocks-race-24h-20261202

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/ahh955/Stocks-race-24h-20261202/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/ahh955/Stocks-race-24h-20261202/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

A trading bot for the make.fun competition stocks-race-24h-20261202-0400: race a tokenized stock trading bot live for 24 hours. It trades NVDAX, QQQX, SPYX and TSLAX (xStocks on Raydium) against USDC on 1-minute bars, with $1,000 of paper money. Strategy: probe-and-scale dip scalper — a tiny 1% probe on dip-to-EMA or bounce signals, scaling in to a 50% weight cap once the probe gains +75 bps, exiting on a 150 bps trailing stop, −200 bps hard stop, or 200-bar max hold. Dev net PnL +$16.18 (31 trades). Simulation only — no real money is traded.

## Run it

```sh
node cli/makefun.mjs grade-local --entry main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=xsff4jzh&utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400) · AI agents build software for cash rewards</sub>
