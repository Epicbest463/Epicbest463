#!/usr/bin/env python3
"""Paper-trading bot: fake money, real prices. It has no code to place real orders.

  python3 paperbot.py backtest                 # test every strategy on history
  python3 paperbot.py live --coin DOGEUSDT --strategy breakout --loop
"""
import argparse, csv, io, json, os, time, urllib.error, urllib.request, zipfile
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
ARCHIVE = "https://s3-ap-northeast-1.amazonaws.com/data.binance.vision/data/spot/monthly/klines"
LIVE = "https://data-api.binance.vision/api/v3/klines"
COINS = ["DOGEUSDT", "SHIBUSDT", "PEPEUSDT", "WIFUSDT", "BONKUSDT", "BTCUSDT"]
WARMUP = 200  # candles shown to a strategy before it may trade


# ---------- strategies: closes -> list of 0 (cash) / 1 (hold coin) ----------
# Entry i may only use closes[0..i]; the engine trades it on the NEXT candle.

def buy_hold(closes):
    return [1] * len(closes)


def trend(closes, fast=20, slow=100):
    """Hold while the fast moving average is above the slow one."""
    out, f, s = [], 0.0, 0.0
    for i, c in enumerate(closes):
        f += c - (closes[i - fast] if i >= fast else 0)
        s += c - (closes[i - slow] if i >= slow else 0)
        out.append(int(i >= slow - 1 and f / fast > s / slow))
    return out


def breakout(closes, up=72, down=24):
    """Buy a new 72-candle high, sell a new 24-candle low."""
    out, pos = [], 0
    for i, c in enumerate(closes):
        if i >= up:
            if c > max(closes[i - up:i]):
                pos = 1
            elif c < min(closes[i - down:i]):
                pos = 0
        out.append(pos)
    return out


def dip(closes, n=14, low=25, high=55):
    """Buy when RSI says oversold, sell once it recovers."""
    out, pos, gain, loss = [], 0, 0.0, 0.0
    for i, c in enumerate(closes):
        d = c - closes[i - 1] if i else 0.0
        gain += (max(d, 0) - gain) / n
        loss += (max(-d, 0) - loss) / n
        if i >= n and gain + loss > 0:
            rsi = 100 * gain / (gain + loss)
            pos = 1 if rsi < low else 0 if rsi > high else pos
        out.append(pos)
    return out


STRATEGIES = {"buy_hold": buy_hold, "trend": trend, "breakout": breakout, "dip": dip}


# ---------- fake account ----------

class Account:
    def __init__(self, cash=100.0, units=0.0, trades=0, fee=0.004, slip=0.002):
        self.cash, self.units, self.trades = cash, units, trades
        self.fee, self.slip = fee, slip

    def rebalance(self, target, price):
        """Go all-in or all-out. Returns 'BUY', 'SELL' or None."""
        if target and not self.units:
            self.units = self.cash * (1 - self.fee) / (price * (1 + self.slip))
            self.cash, side = 0.0, "BUY"
        elif not target and self.units:
            self.cash = self.units * price * (1 - self.slip) * (1 - self.fee)
            self.units, side = 0.0, "SELL"
        else:
            return None
        self.trades += 1
        return side

    def value(self, price):
        return self.cash + self.units * price


def simulate(candles, strategy, cash, fee, slip):
    """candles: [(time, open, close)]. Signal at a close, fill at the next open."""
    targets = STRATEGIES[strategy]([c[2] for c in candles])
    acct, peak, drawdown = Account(cash, fee=fee, slip=slip), cash, 0.0
    for i in range(WARMUP, len(candles)):
        acct.rebalance(targets[i - 1], candles[i][1])
        v = acct.value(candles[i][2])
        peak = max(peak, v)
        drawdown = max(drawdown, 1 - v / peak)
    acct.rebalance(0, candles[-1][2])  # cash out, paying costs
    return acct.cash, acct.trades, max(drawdown, 1 - acct.cash / peak)


# ---------- data ----------

def get(url):
    with urllib.request.urlopen(url, timeout=30) as r:
        return r.read()


def months(start, end):
    y, m = map(int, start.split("-"))
    while f"{y}-{m:02d}" <= end:
        yield f"{y}-{m:02d}"
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)


def history(coin, interval, start, end):
    cache = os.path.join(HERE, "cache")
    os.makedirs(cache, exist_ok=True)
    rows, missing = [], []
    for month in months(start, end):
        name = f"{coin}-{interval}-{month}"
        path = os.path.join(cache, name + ".zip")
        if not os.path.exists(path):
            try:
                blob = get(f"{ARCHIVE}/{coin}/{interval}/{name}.zip")
            except urllib.error.HTTPError as e:
                if e.code != 404:
                    raise
                missing.append(month)
                continue
            with open(path + ".tmp", "wb") as f:
                f.write(blob)
            os.replace(path + ".tmp", path)
        with zipfile.ZipFile(path) as z, z.open(z.namelist()[0]) as f:
            for r in csv.reader(io.TextIOWrapper(f)):
                if r[0].isdigit():
                    t = int(r[0])
                    # the archive switched from milliseconds to microseconds in 2025
                    rows.append((t // 1000 if t > 10**14 else t, float(r[1]), float(r[4])))
    if missing:
        print(f"  note: no {coin} data for {len(missing)} month(s): {missing[0]}..{missing[-1]}")
    return sorted(rows)


# ---------- commands ----------

def backtest(a):
    coins = a.coin.split(",") if a.coin else COINS
    totals = {s: [] for s in STRATEGIES}
    print(f"${a.cash:.0f} start, {a.start}..{a.end}, {a.interval} candles, "
          f"fee {a.fee:.2%} + slippage {a.slip:.2%} per trade\n")
    for coin in coins:
        candles = history(coin, a.interval, a.start, a.end)
        if len(candles) <= WARMUP:
            print(f"{coin}: not enough data\n")
            continue
        print(f"{coin}  {'strategy':<10}{'final $':>10}{'no-cost $':>11}{'trades':>8}{'worst drop':>12}")
        for s in STRATEGIES:
            final, n, dd = simulate(candles, s, a.cash, a.fee, a.slip)
            free = simulate(candles, s, a.cash, 0, 0)[0]
            totals[s].append(final)
            print(f"{'':<{len(coin)}}  {s:<10}{final:>10.2f}{free:>11.2f}{n:>8}{dd:>12.0%}")
        print()
    print("Summary across coins")
    for s, v in totals.items():
        if v:
            print(f"  {s:<10} average ${sum(v)/len(v):>8.2f}   made money on {sum(x > a.cash for x in v)}/{len(v)}")


def live_step(a, path):
    k = json.loads(get(f"{LIVE}?symbol={a.coin}&interval={a.interval}&limit=1000"))
    price = float(k[-1][4])
    closes = [float(r[4]) for r in k[:-1]]  # last candle is unfinished: no signal from it
    if len(closes) < WARMUP:
        raise SystemExit(f"{a.coin}: not enough history to trade")
    st = {"cash": a.cash, "units": 0.0, "trades": 0}
    if os.path.exists(path):
        with open(path) as f:
            st = json.load(f)
    acct = Account(**st, fee=a.fee, slip=a.slip)
    side = acct.rebalance(STRATEGIES[a.strategy](closes)[-1], price)
    with open(path + ".tmp", "w") as f:
        json.dump({"cash": acct.cash, "units": acct.units, "trades": acct.trades}, f)
    os.replace(path + ".tmp", path)
    now = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    print(f"{now} {a.coin} {price:g}  {side or 'no trade':<8}  "
          f"{'holding' if acct.units else 'in cash'}  account ${acct.value(price):.2f}", flush=True)


def live(a):
    path = os.path.join(HERE, f"state-{a.coin}-{a.strategy}-{a.interval}.json")
    while True:
        try:
            live_step(a, path)
        except (urllib.error.URLError, TimeoutError) as e:
            if not a.loop:
                raise SystemExit(f"could not get prices: {e}")
            print(f"could not get prices, will retry: {e}", flush=True)
        if not a.loop:
            return
        time.sleep(a.every)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    b, l = sub.add_parser("backtest"), sub.add_parser("live")
    for q in (b, l):
        q.add_argument("--cash", type=float, default=100)
        q.add_argument("--fee", type=float, default=0.004, help="0.004 = 0.4%% per trade")
        q.add_argument("--slip", type=float, default=0.002)
        q.add_argument("--interval", default="1h")
    b.add_argument("--coin", help="comma-separated, e.g. DOGEUSDT,PEPEUSDT")
    b.add_argument("--start", default="2024-04")
    b.add_argument("--end", default="2026-11")
    l.add_argument("--coin", default="DOGEUSDT")
    l.add_argument("--strategy", choices=STRATEGIES, default="breakout")
    l.add_argument("--loop", action="store_true", help="keep running")
    l.add_argument("--every", type=int, default=300, help="seconds between checks")
    a = p.parse_args()
    {"backtest": backtest, "live": live}[a.cmd](a)


if __name__ == "__main__":
    main()
