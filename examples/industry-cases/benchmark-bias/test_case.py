import unittest
from collections import Counter
from io import BytesIO
from zipfile import ZipFile

from prepare import INDUSTRIES, MONTHS, TABLE, basis_points, load_panel, read_panel
from scenarios import enumerate_cases, verify


class InputTests(unittest.TestCase):
    def test_units_and_sentinels(self):
        self.assertEqual(basis_points(" 1.23"), 123)
        self.assertEqual(basis_points("0.00"), 0)
        for value in ("-99.99", "-999.00", "", "NaN", "inf", "0.001", "-101"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                basis_points(value)

    def test_incomplete_or_duplicate_data(self):
        header = ["month", *INDUSTRIES]
        row = ["200001"] + ["1"] * 10
        for rows in (
            [header, row, row],
            [header, row[:-2]],
            [header, row[:-2] + ["", ""]],
            [header[:-1] + [header[1]], row],
            [header, ["200002"] + row[1:]],
        ):
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                read_panel(iter(rows), ["200001"])

    def test_only_value_weighted_monthly_table(self):
        z = BytesIO()
        header = "," + ",".join(INDUSTRIES)
        rows = "\n".join(m + ",1.23" * 10 for m in MONTHS)
        with ZipFile(z, "w") as archive:
            archive.writestr(
                "10_Industry_Portfolios.csv",
                f"Notes\n  {TABLE}\n{header}\n{rows}\n\nOther table\n{header}\n{rows}\n",
            )
        panel = load_panel(z)
        self.assertEqual(len(panel), 10)
        self.assertEqual(panel["2026-10"]["HiTec"], 123)


class ScenarioTests(unittest.TestCase):
    def test_coverage(self):
        cases = list(enumerate_cases({"one": load_panel()["2000-01"]}))
        keys = {key for key, *_ in cases}
        self.assertEqual(len(cases), 840)
        self.assertEqual(len(keys), 840)
        self.assertEqual(Counter(k[-1] for k in keys), {i: 84 for i in INDUSTRIES})
        self.assertTrue(all(a < b < c and x not in (a, b, c) for _, a, b, c, x in keys))

    def test_complete_tie_with_positive_returns(self):
        panel = {"one": dict.fromkeys(INDUSTRIES, 100)}
        # Portfolio = full = skip = 1%. Zero-filling gives 0.9%.
        self.assertTrue(all((f, s, z) == (0, 0, 1) for _, f, s, z in enumerate_cases(panel)))

    def test_invalid_mask_and_duplicate_scenario(self):
        row = dict(month="one", h1="A", h2="B", h3="C", missing="D",
                   full_sign=1, skip_sign=1, zero_sign=1)
        with self.assertRaisesRegex(ValueError, "held"):
            verify({}, [dict(row, missing="A")], [], [])
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            verify({}, [row, row], [], [])
