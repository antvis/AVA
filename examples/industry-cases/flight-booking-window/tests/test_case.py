import csv
import gzip
import unittest
from io import BytesIO

from scripts.prepare import ROUTES, rows
from scripts.verify import check, rank, replay, window


class CaseTests(unittest.TestCase):
    def test_missing_day_cannot_be_replaced_by_next_row(self):
        days = {8: 1, 9: 2, 10: 3, 12: 4, 13: 5}
        self.assertIsNone(window(lambda q, d, a, b: days.get(d), 0, 10, "A", "B"))

    def test_radius_never_increases_fare(self):
        def f(q, d, a, b):
            return abs(d - 103)

        self.assertEqual([window(f, 0, 100, "A", "B", r) for r in range(5)], [3, 2, 1, 0, 0])

    def test_nearest_rank(self):
        self.assertEqual(rank([10, 20, 30, 40], 25), 10)
        self.assertEqual(rank([10, 20, 30, 40], 30), 20)

    def test_today_excluded_and_future_cannot_change_trigger(self):
        prices = {(q, q + 21, "A", "B"): 100 for q in range(14)}
        prices[14, 35, "A", "B"] = 100
        self.assertEqual(replay(prices, 14, 35, "A", "B", 25)[1], (0, 100))
        prices[15, 35, "A", "B"] = 1
        self.assertEqual(replay(prices, 14, 35, "A", "B", 25)[1], (0, 100))

    def test_no_threshold_with_13_history_days(self):
        prices = {(q, q + 21, "A", "B"): 200 for q in range(13)}
        prices[13, 34, "A", "B"] = 1
        self.assertIsNone(replay(prices, 13, 34, "A", "B", 25)[1])
        prices[20, 34, "A", "B"] = 250
        self.assertEqual(replay(prices, 13, 34, "A", "B", 25)[1], (7, 250))

    def test_route_and_lead_isolation(self):
        prices = {(q, q + 21, "B", "A"): 200 for q in range(28)}
        prices.update({(q, q + 22, "A", "B"): 200 for q in range(28)})
        prices[28, 49, "A", "B"] = 5
        self.assertIsNone(replay(prices, 28, 49, "A", "B", 50)[1])

    def test_verify_rejects_missing_or_repeated_route(self):
        ref = [{"route": "A"}, {"route": "B"}]
        for bad in [ref[:1], ref[:1] * 2, [ref[0], {}]]:
            with self.assertRaises(ValueError):
                check(bad, ref, "mutation")

    def test_sources(self):
        self.assertEqual(len(ROUTES), 16)
        for r in ROUTES:
            self.assertIn(r[4:] + "-" + r[:3], ROUTES)
        with self.assertRaises(ValueError):
            list(rows(BytesIO(b"bad,header\n")))

    def test_real_examples(self):
        with gzip.open("data/quotes.csv.gz", "rt") as f:
            p = {(int(r["q"]), int(r["d"]), r["origin"], r["dest"]): int(r["cents"]) for r in csv.DictReader(f)}
        for a, b, expected in [("ATL", "BOS", (45118, 15456, 44920)), ("LAX", "IAD", (59921, 59721, 52120))]:

            def fare(q, d, a=a, b=b):
                return p[q, d, a, b] + p[q, d + 10, b, a]

            self.assertEqual((fare(0, 9), min(fare(0, d) for d in range(7, 12)), fare(7, 9)), expected)


if __name__ == "__main__":
    unittest.main()
