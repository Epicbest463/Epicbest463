# Bot arena

60 bots paper trade fake $50 accounts on real prices. It cannot place real orders.
Open `index.html` in a browser: it is one file and needs no install. It fetches live
prices while open and falls back to the prices saved inside it when offline.

    node build.mjs             # fresh prices, rebuilds index.html
    node study.mjs             # scoreboard as text (fees: fomo, major or none)
    node --test arena.test.mjs # tests

Edit `engine.js` (bots, accounts), `lessons.js` (how-to lessons, must match the bots) and `page.html` (the site), not `index.html`.

Live practice began 2026-12-24 00:00 UTC. Do not move that date or edit a bot's rules:
it turns new results into hindsight. The live test is replayed from real prices each time,
so nothing has to stay running.

## Result on 2026-12-23, small-trade FOMO fees, average of 8 coins

| | past 18 months | last 6 months |
|---|---|---|
| Crash Catcher | $53.15 | $52.06 |
| Just Hold | $13.45 | $40.20 |
| Luckiest of 60 random bots | $36.49 | $49.78 |

No other bot made money in both. Crash Catcher is fragile: 60 trades from about 25
separate days, a 12% trigger instead of 15% lost money ($30.1 and $48.2), and acting 4 hours
late lost money in the past test ($48.7).

Ten bots were added on 2026-12-23, before live practice began. None passed the past tests.

## Assumptions

- Fees: under $5, $0.10; to $47.50, 2%; to $190, $0.95; above, 0.5%. These come from third-party
  guides (fomo.family's own blog says "0.50%, minimum up to $0.95"). FOMO's terms were not readable
  from the build machine, so its rules on bots are unchecked.
- Slippage is a fixed 0.05% to 0.3%. New coins cost much more.
- The coins are survivors, which flatters every result.
