# paperbot

Trades fake money on real prices. It cannot place real orders. Needs only Python 3.

    python3 paperbot.py backtest                     # all strategies on past prices
    python3 paperbot.py backtest --coin PEPEUSDT --fee 0.001
    python3 paperbot.py live --coin DOGEUSDT --strategy breakout --loop
    python3 -m unittest                              # tests

`live` starts with a fake $100 and saves its position in a `state-*.json` file;
delete that file to start over. Prices come from Binance's public data.

Strategies: `buy_hold`, `trend` (moving averages), `breakout` (new highs), `dip` (RSI).

## Result: $100, April 2024 to November 2026, 1h candles

Average final balance over DOGE, SHIB, PEPE, WIF, BONK and BTC, with a 0.4% fee
and 0.2% slippage per trade:

| strategy | final | coins that made money |
|---|---|---|
| buy_hold | $31.12 | 0/6 |
| trend | $12.19 | 0/6 |
| breakout | $17.57 | 0/6 |
| dip | $38.77 | 0/6 |

Without costs, some coins show a profit; fees and slippage erased it.

## Limits

- These coins are ones that got big enough for Binance. Most meme coins die, so
  real results on new coins would likely be worse.
- Slippage is a fixed guess. Small, thinly traded coins cost much more.
- Tuning settings until the backtest looks good mostly fits the past.
