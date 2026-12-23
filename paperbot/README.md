# paperbot

Trades fake money on real prices. It cannot place real orders.

## The live monitor

`index.html` is the whole site: open it in a browser, or host it with GitHub Pages at
https://epicbest463.github.io/Epicbest463/paperbot/ once Pages is turned on for this branch.
It shows every order, balance and chart for 5 strategies on 8 coins, updates prices
every 5 seconds, and scores each bot on a past test and a practice test.

Practice started 2026-12-23 20:00 UTC (ETH, SOL and the daily dip strategy: 2026-12-24
00:00 UTC). Do not move that date or edit a running
strategy's rules, since that turns new results into hindsight. Add new strategies
with their own `start`.

A check at every 00:00 UTC keeps only the bots that hold up. Bots that failed the past test
never start practice. The rest are removed for good once they are down more than 15%, or once
their practice test is finished (56 days, 5 completed trades) and they are not ahead of both
$100 and holding the coin. The page works this out from prices, so no scheduled job is needed.
Removed bots stay listed, and the totals include the result of any bot removed during practice.

    node study.mjs           # same scoreboard as text
    node --test app.test.mjs # app tests

## The command-line bot

Needs only Python 3. Uses 1-hour candles by default; the app uses 4-hour ones.

    python3 paperbot.py backtest                     # all strategies on past prices
    python3 paperbot.py backtest --coin PEPEUSDT --fee 0.001
    python3 paperbot.py live --coin DOGEUSDT --strategy breakout --loop
    python3 -m unittest                              # tests

`live` starts with a fake $100 and saves its position in a `state-*.json` file;
delete that file to start over. Prices come from Binance's public data.

Strategies: `buy_hold`, `trend` (moving averages), `breakout` (new highs), `dip` (RSI).

## Command-line result: $100, April 2024 to November 2026, 1h candles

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
