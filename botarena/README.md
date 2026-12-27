# Bot arena

100 strategies and a few challengers paper trade fake $100 accounts on real prices. It cannot place real orders.
Open `index.html` in a browser: it is one file and needs no install. It fetches live
prices while open and falls back to the prices saved inside it when offline.

    node build.mjs             # fresh prices, rebuilds index.html
    node study.mjs             # scoreboard as text (fees: fomo, major or none)
    node --test arena.test.mjs # tests

Edit `engine.js` (bots, accounts), `lessons.js` (how-to lessons, must match the bots) and `page.html` (the site), not `index.html`.

Live practice began 2026-12-24 00:00 UTC. Do not move that date or edit a bot's rules:
it turns new results into hindsight. The live test is replayed from real prices each time,
so nothing has to stay running.

## Result before live practice, small-trade FOMO fees, average of 8 coins

The user changed every account from $50 to $100 on 2026-12-24, hours into live practice and before Crash Catcher had
traded. Which bots passed did not change.

| | past 18 months | last 6 months |
|---|---|---|
| Crash Catcher | $120.27 | $106.57 |
| Just Hold | $27.20 | $81.78 |
| Luckiest of 60 random bots | $79.53 | $103.81 |

No other bot made money in both. Crash Catcher is fragile: 60 trades from about 25
separate days, a 12% trigger instead of 15% lost money, and acting 4 hours
late lost money in the past test (both measured with $50 accounts).

Ten bots were added on 2026-12-23, before live practice began. None passed the past tests.

## Assumptions

- Fees: under $5, $0.10; to $47.50, 2%; to $190, $0.95; above, 0.5%. These come from third-party
  guides (fomo.family's own blog says "0.50%, minimum up to $0.95"). FOMO's terms were not readable
  from the build machine, so its rules on bots are unchecked.
- Slippage is a fixed 0.05% to 0.3%. New coins cost much more.
- The coins are survivors, which flatters every result.

## The 100 Test

`hundred.js` adds 42 strategies to the 58 real bots, $100 each. Every strategy takes the
same 100 fixed tests (one coin for 30 days, 50 older and 50 newer) and then trades live
from 2026-12-24 00:00 UTC. The goal is 80 of 100. Never edit a rule after that start.

At the start, with small-trade fees: RSI Classic won the most (41) but lost $4.19 per test.
The luckiest of 100 random bots won 39. Only Crash Catcher (+$1.68) and Careful Crash
Catcher (+$0.55) made money on average, and both sat out most tests.

## The 1,000 Test

`thousand.mjs` scores every strategy once on 1,000 other tests (98 coins, 30 days each, none
shared with the first 100) and writes `thousand.json`. This is the main score on the Strategies page. First run: nothing made money. Best were Bull Flag
(-$0.40 per test, only 72 tests traded) and Crash Catcher (-$0.56); best random bot -$3.23, holding -$6.40.

`grand.js` holds the Grand Strategy, one entry per version. Version 1 was written once, not
tuned, and failed (-$1.59 per test). Never edit a version: add a new one with a future `since`.

## Meme coins

`node memes.mjs` finishes batches that are 12 hours old and picks a new one: up to 8 Solana coins of each
type (brand new, almost graduated, graduated, trending, survivors), by fixed rules in `memes.js`. A fake $100
goes in each, with FOMO-style fees and the price drop from selling into a small pool. An emptied pool counts
as losing the $100. `node memes.mjs past` tests coins that graduated 13 to 60 hours ago, dead ones included.
Results live in `memes.json`: commit it, because past batches can't be rebuilt. The free price service is slow
(about 30 requests a minute), so a run takes a few minutes. Prices: GeckoTerminal and DexScreener.

`memesafe.js` saves danger signs for each coin in the hour it is picked (holders, biggest wallets, print and freeze rights from
GoPlus, pool size) and later compares coins with and without each sign. The limits were fixed before any result. Never change them.

## The 30-Day Race

`month.js`: every strategy gets one fake $100 pot and puts all of it into each trade, so gains and losses are traded
again. Live rounds of 30 days start 2026-12-25 00:00 UTC, back to back, everyone starting again at $100. The rules at the
top of that file were set before the first round: never change them. The page also replays the 24 months before. First
look: of 22 past winners, only 4 made money the month after, and no strategy averaged above $100.

## The Bot Lab

`node lab.mjs` builds 10,000 bots from the parts in `lab.js` and knocks them out over three periods (16, 4 and 4 months) on 100
coins, next to 10,000 random twins. 596, 31 and then 10 survived; of the random ones 1, 0 and 0. All 10 buy after a crash.
The three finalists are stored in `lab.json`. Without its 3 best days, each one loses money, and the coins are today's
survivors, so this is a clue and not proof. `build.mjs` replays their live trades from 2026-12-25 00:00 UTC. Never rerun
`lab.mjs` after that date or change `lab.js`: it would swap the finalists.

## The Crash Test

`node history.mjs <folder>` downloads 4-hour candles since 2019 for every USDT coin on Binance, delisted ones included (about 6
minutes, 200 MB, keep it out of the repo). `node crash.mjs <folder>` then runs 19 crash-buying bots on 594 coins, 203 of them
delisted, and writes `crash.json`. Result: 18 of 19 beat random buys of the same coins, but none is clearly above zero after
fees, and one $100 pot trading one coin at a time went broke with all 19. Coins that crash while Bitcoin is calm keep falling
(Lonely Crash, -$6.60 per trade). Slow Bleed (+$1.89) and Market Crash (+$1.75) trade live (`CRASH_LIVE` in `lab.js`).

`duel.js` holds the challengers (Calm Bot, Wild Bot, Team of Four, the finalists), the bet sizes and the risk meter.
`node notes.mjs` reruns the team, calm or wild, and bet size experiments and writes `notes.json`.

## Saved sums and the practice account

`summary.js` works out everything that only depends on saved prices, once, in `build.mjs` (stored as `PRE`). The page used to
do this on every visit: about 9 seconds on a slow phone, now about 1. A test checks the saved numbers equal the old ones.

`practice.js` turns a list of saved orders into a balance. An order fills at the first price of the next 4-hour candle, like a
bot's. The claude.ai page can't fetch prices, so orders fill there after the next price update. Orders are stored in the page's
database under `data/users/<viewer id>`, private to each viewer, and in the browser first in case the database is unreachable.
An order stays on the device (`botarenaOrders`, marked `sent`) until a fresh database answer has it, at least 2 minutes. Cancelled ids are
kept for 30 days (`botarenaGone`), so an old answer or another tab can't bring them back. Orders are joined by id, so none counts twice.
The artifact must keep declaring the `db` and `user` capabilities. The downloaded file has no database and saves in the browser.

## Research tools (for every new test)

| File | Job |
|---|---|
| `data.mjs` | Downloads 1h, 4h or 1d candles, delisted coins included, with a manifest: source, time, checksum and every problem found |
| `costs.mjs` | Measures the cost of a $100 trade in live order books and writes `costs.json` |
| `sim.js` | The one shared simulator. Tests check it gives the same money as the older ones, which stay frozen until the live test ends |
| `evaluate.js` | Win rate, profit factor, Sharpe, drawdown, recovery, yearly return, luck check, labels, walk-forward |
| `journal.mjs` | Adds each experiment to `journal.json`. Entries are never overwritten |

    node data.mjs <folder> 1h 2022-01-01   # about 10 minutes, keep the folder out of the repo
    node costs.mjs
    node hours.mjs <folder>                # does holding for hours work? writes hours.json and a journal entry

The luck check is the deflated Sharpe ratio (Bailey and Lopez de Prado, 2014). The bar is what the best of 100 useless
strategies would reach by chance over the same days. It assumes the 100 are independent, which makes the bar a bit too high,
and it does not count the 10,000 Bot Lab bots.

`hours.mjs` result (2026-12-24, 577 coins, 187 delisted, 2022 to 2026): none of 80 combinations of a simple buy rule and a
holding time passed, and none of the 50 that hold 12 hours or less. The rules were written before the first run.

`ideas.js` is the "Test an idea" page: any mix of the Bot Lab's parts, tested in the browser on 8 coins. It compares the rule with
the same signals moved to 300 or more other moments. The bar rises with every different idea tested (5% divided by the number of ideas),
and ideas that passed are judged again after each new one. Ideas and their new trades are kept on the device.

`ask.js` holds the rules and the number check for "Ask Claude" (Tests). The page sends the saved results with each question through
the artifact's `sample` capability, and flags any number in the answer that isn't in them. Claude may run up to 3 real idea tests per
question. The artifact must declare `db`, `user` and `sample`.

`coins.js` works out the coin map: price changes and how alike the 8 coins move over 90 days. "Since your last visit" on the
Home page compares with what this device saw last time. Tested ideas sync through `data/users/<viewer id>/lists/ideas`.

`copy.js` holds the Copy Test's rules, fixed on December 26 2026: 20 past winners and 20 random public Hyperliquid traders, a fake $100
copying each one for 56 days. `node copy.mjs` brings it up to date from public data (no account, no keys, no orders). Commit `copy.json`,
because old one-minute prices disappear after about 3 days. `node copy.mjs pick` chose the traders and refuses to run twice.

`profile.js` works out everything in a strategy's profile (money line, drops, months, trade results, old against new prices, markets it suits,
"getting worse" check), the Risk page and the meme coin survival rules. `quality.mjs` is the data check that runs with every build.
`node memes.mjs alive` only checks which picked coins still trade.

## Daily ideas and the hourly update

`drafts.mjs` holds the newest ideas. They are written before testing, then `node factory.mjs <history folder>` tests each one once on every USDT
coin since 2019, delisted ones included (`node history.mjs <folder>` downloads them, about 6 minutes). All results stay in `factory.json`,
failures too. The rules for a spark are in `factory-core.mjs` and never change to let an idea pass. `build.mjs` works out each spark's live trades.

`hourly.sh` updates the meme coins (`node memes.mjs hour`), saves `memes.json` and rebuilds the page. It also collects the market history of four chains (see `../backend/README.md`). Every job writes what really happened to `jobs/<name>.json` (`job.mjs`): `SUCCESS`, `PARTIAL_SUCCESS`, `FAILED` or `SKIPPED`.

## Pages

The menu has five pages: Home (#today), Strategies, Tests, Meme coins and Practice (the only page where a person trades). How it works is
the footer link. The rest sits under one of them, and every old link still works:

| Menu | Also holds |
|---|---|
| Strategies (#strategies) | 30-Day Race (#month), Battles (#battles), Risk (#risk) with Coin map (#risk/coins) and Data check (#risk/data) |
| Tests (#tests, a list with a one-line answer each) | #tests/copy, crash, hours, knock, other and #lab/fact, idea, ask, log |
| Practice (#practice) | Lessons (#learn) |

Layout rules since 2026-12-27: each page answers one question at the top, shows one main thing, and puts the rest in closed parts
(`details.sec`) whose title carries the short answer, bad results included (`tell` in `page.html`). The line under the header (`#honest`)
always says the money is fake. A chart in a closed part is drawn when it opens (`wait`, `drawLate`).

On 2026-12-24 the Arena, 100
Test and 1,000 Test pages became one Strategies page, and the daily 100, weekly five, Grand Strategy, 1st places, profit
calendar, chart reader, fee calculator and list of new coins were removed. The 100 past tests are no longer shown.
Losing strategies stay on the site: hiding them would make the winners look better than they are.

Ideas taken from other AI trading sites (checked 2026-12-24): Alpha Arena's fee, hold time and average win and loss columns, its
exit plan for every open trade, and Freqtrade's check that no bot can see future prices (already in our tests). Public
contest results are on the How it works page, with sources.
