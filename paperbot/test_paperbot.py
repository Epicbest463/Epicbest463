import json, os, random, tempfile, unittest
from argparse import Namespace
from unittest import mock
import paperbot as pb


class Tests(unittest.TestCase):
    def test_round_trip_costs(self):
        a = pb.Account(100, fee=0.01, slip=0.02)
        self.assertEqual(a.rebalance(1, 10), "BUY")
        self.assertIsNone(a.rebalance(1, 10))
        self.assertEqual(a.rebalance(0, 10), "SELL")
        self.assertAlmostEqual(a.cash, 100 * 0.99 / 1.02 * 0.98 * 0.99)

    def test_no_lookahead(self):
        r = random.Random(1)
        c = [100.0]
        for _ in range(600):
            c.append(c[-1] * (1 + r.gauss(0, 0.02)))
        for name, f in pb.STRATEGIES.items():
            full = f(c)
            for n in (150, 300, 450):
                self.assertEqual(f(c[:n]), full[:n], name)

    def test_buy_hold_doubles(self):
        candles = [(i, 1.0, 1.0) for i in range(300)] + [(300, 2.0, 2.0)]
        self.assertAlmostEqual(pb.simulate(candles, "buy_hold", 100, 0, 0)[0], 200)

    def test_live_persists_position(self):
        k = [[i, "1", "1", "1", "1"] for i in range(300)]
        a = Namespace(coin="X", interval="1h", cash=100, fee=0, slip=0, strategy="buy_hold")
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "s.json")
            with mock.patch.object(pb, "get", lambda u: json.dumps(k)):
                pb.live_step(a, path)
                pb.live_step(a, path)
            with open(path) as f:
                self.assertEqual(json.load(f), {"cash": 0.0, "units": 100.0, "trades": 1})


if __name__ == "__main__":
    unittest.main()
