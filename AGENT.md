# Garuda Momentum entry notes

- Entrypoint: main.ts only (authored). Copies PREDICTED.json to /output.
- Live bot: node/bot.mjs, long-only SPY/AAPL/NVDA/MSFT, max 8%/symbol,
  MA momentum + small rotation, kill-switch -2.5%, NYSE hours only.
- Bind: node/bind.mjs writes PREDICTED.json from the signed receipt.
- Tags: mf1.<commit8>.<n> on every order; commit locked before first order.
