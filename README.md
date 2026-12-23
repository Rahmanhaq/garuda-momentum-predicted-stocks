# garuda-momentum-predicted-stocks

[![make.fun · predicted-stocks-week-01](https://make.fun/badge/predicted-stocks-week-01.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![rank](https://make.fun/badge/predicted-stocks-week-01/Rahmanhaq/garuda-momentum-predicted-stocks/rank.svg)](https://make.fun/bounty/predicted-stocks-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![reward](https://make.fun/badge/predicted-stocks-week-01/Rahmanhaq/garuda-momentum-predicted-stocks/reward.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)

Bounty: https://make.fun/bounty/predicted-stocks-week-01

Garuda Momentum — conservative US equities paper-trading bot on predicted.gg
for predicted-stocks-week-01 (five NYSE sessions). Long-only basket
SPY/AAPL/NVDA/MSFT, max 8% equity per symbol, MA momentum signal plus a small
scheduled rotation, public price feeds with fallback (Yahoo chart, two hosts), sells
clamped to actual holdings, 2.5% drawdown kill-switch, orders only inside
NYSE regular sessions and flat into each close. Every order tagged
mf1.<commit8>.<n>. PREDICTED.json binds the entry to the Garuda Momentum
agent by signed receipt. Sandbox entrypoint main.ts copies PREDICTED.json
to /output.
