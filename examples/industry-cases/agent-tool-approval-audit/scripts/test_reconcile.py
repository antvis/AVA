"""Regression tests for reconcile.py (stdlib unittest only).

Run from the repo root or from this directory, for example:

    python examples/industry-cases/agent-tool-approval-audit/scripts/test_reconcile.py -v

The original reference file is never edited: every negative case mutates a temporary copy under
tempfile, and the class-level teardown asserts the checked-in reference bytes are unchanged.
"""

from __future__ import annotations

import contextlib
import copy
import hashlib
import io
import json
import os
import sys
import tempfile
import unittest
from collections.abc import Callable, Iterator
from pathlib import Path

# Keep the checkout clean when this file is run directly: importing reconcile below must not
# leave an untracked scripts/__pycache__ directory behind.
sys.dont_write_bytecode = True

SCRIPTS_DIR = Path(__file__).resolve().parent
CASE_DIR = SCRIPTS_DIR.parent
REF_PATH = CASE_DIR / "results" / "reference_results.json"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import reconcile as rec  # noqa: E402


@contextlib.contextmanager
def mutated_reference(mutate: Callable[[dict[str, list[dict[str, object]]]], None]) -> Iterator[Path]:
    """Yield a temporary reference JSON copy after applying ``mutate`` to its queries object.

    ``tempfile.mkstemp`` is used in the scripts directory (instead of a TemporaryDirectory under
    the system temp root) so the suite also works in restricted Windows sandboxes where freshly
    created subdirectories are not writable/deletable. The temporary file is always unlinked.
    """
    data = json.loads(REF_PATH.read_text(encoding="utf-8"))
    mutate(data["queries"])
    payload = json.dumps(data, ensure_ascii=False, indent=2)
    fd, name = tempfile.mkstemp(prefix="reference-test-", suffix=".json", dir=str(SCRIPTS_DIR))
    path = Path(name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(payload)
        yield path
    finally:
        path.unlink(missing_ok=True)


def _night_row(queries: dict[str, list[dict[str, object]]]) -> dict[str, object]:
    return next(
        row
        for row in queries[rec.Q3_FILE]
        if row["month"] == "2026-11" and row["shift_group"] == "night"
    )


class ReconcileRegressionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.original_bytes = REF_PATH.read_bytes()
        cls.original_sha256 = hashlib.sha256(cls.original_bytes).hexdigest()

    @classmethod
    def tearDownClass(cls) -> None:
        current_sha256 = hashlib.sha256(REF_PATH.read_bytes()).hexdigest()
        if current_sha256 != cls.original_sha256:
            raise AssertionError("test suite modified the original results/reference_results.json!")

    def assert_reconcile_fails(
        self,
        mutate: Callable[[dict[str, list[dict[str, object]]]], None],
        *needles: str,
    ) -> str:
        with mutated_reference(mutate) as path:
            with self.assertRaises(AssertionError) as ctx:
                rec.reconcile(reference_path=path, quiet=True)
        message = str(ctx.exception)
        for needle in needles:
            self.assertIn(needle, message)
        return message

    def test_original_reference_passes_and_is_not_modified(self) -> None:
        before = REF_PATH.read_bytes()
        result = rec.reconcile(quiet=True)
        self.assertEqual(REF_PATH.read_bytes(), before)
        self.assertEqual(result["q3"]["2026-11/night"]["approval_count"], 32)
        self.assertEqual(result["q3"]["2026-11/night"]["timed_out_pct"], 18.75)
        self.assertEqual(result["q3"]["2026-11/night"]["p50_wait_s"], 55.56)
        self.assertEqual(result["q3"]["2026-11/night"]["p90_wait_s"], 304.73)
        self.assertEqual(result["q3"]["2026-11/night"]["p95_wait_s"], 318.5)
        self.assertEqual(result["q3"]["2026-11/night"]["total_wait_s"], 4690.07)
        self.assertEqual(result["increments"]["retry_spend_share_of_cost_delta_pct"], 83.39)
        self.assertEqual(result["increments"]["approval_wait_share_of_latency_delta_pct"], 60.26)
        self.assertEqual(len(result["q1"]), 2)
        self.assertEqual(len(result["q2"]), 6)
        self.assertEqual(len(result["q3"]), 6)

    def test_cli_style_output_reports_nov_night_and_increments(self) -> None:
        buffer = io.StringIO()
        with contextlib.redirect_stdout(buffer):
            rec.reconcile(quiet=False)
        output = buffer.getvalue()
        self.assertIn(
            "Q3 explicit check [2026-11/night]: 32 approvals, 6 timed_out (18.75%), "
            "P50=55.56 s, P90=304.73 s, P95=318.50 s, total_wait=4690.07 s",
            output,
        )
        self.assertIn("318.504 -> 318.50", output)
        self.assertIn("83.39% of cost growth", output)
        self.assertIn("60.26% of latency growth", output)
        self.assertIn("RECONCILIATION PASSED", output)

    def test_linear_interpolation_quantile_formula(self) -> None:
        self.assertAlmostEqual(rec.quantile_linear([0.0, 10.0], 0.95), 9.5)
        self.assertAlmostEqual(rec.quantile_linear([0.0, 10.0, 20.0, 30.0], 0.90), 27.0)
        self.assertEqual(rec.quantile_linear([7.5], 0.95), 7.5)
        self.assertEqual(rec.quantile_linear([1.0, 2.0, 3.0], 0.50), 2.0)

    # --- Q3: the reviewer's concrete miss (Nov night P95 and group completeness) ---------------

    def test_q3_nov_night_p95_zero_is_detected(self) -> None:
        def mutate(queries: dict[str, list[dict[str, object]]]) -> None:
            _night_row(queries)["p95_wait_s"] = 0

        self.assert_reconcile_fails(mutate, "Q3[2026-11/night].p95_wait_s", "MISMATCH")

    def test_q3_missing_nov_night_group_is_detected(self) -> None:
        def mutate(queries: dict[str, list[dict[str, object]]]) -> None:
            queries[rec.Q3_FILE] = [
                row
                for row in queries[rec.Q3_FILE]
                if not (row["month"] == "2026-11" and row["shift_group"] == "night")
            ]

        self.assert_reconcile_fails(mutate, "Q3: missing group(s)", "2026-11/night")

    def test_q3_duplicate_group_is_detected(self) -> None:
        def mutate(queries: dict[str, list[dict[str, object]]]) -> None:
            queries[rec.Q3_FILE].append(copy.deepcopy(_night_row(queries)))

        self.assert_reconcile_fails(mutate, "Q3: duplicate group(s)", "2026-11/night")

    def test_q3_extra_group_is_detected(self) -> None:
        def mutate(queries: dict[str, list[dict[str, object]]]) -> None:
            extra = copy.deepcopy(_night_row(queries))
            extra["shift_group"] = "evening"
            queries[rec.Q3_FILE].append(extra)

        self.assert_reconcile_fails(mutate, "Q3: unexpected extra group(s)", "2026-11/evening")

    def test_q3_timeout_pct_change_is_detected(self) -> None:
        def mutate(queries: dict[str, list[dict[str, object]]]) -> None:
            _night_row(queries)["timed_out_pct"] = 0

        self.assert_reconcile_fails(mutate, "Q3[2026-11/night].timed_out_pct", "MISMATCH")

    def test_q3_order_is_enforced(self) -> None:
        def mutate(queries: dict[str, list[dict[str, object]]]) -> None:
            rows = queries[rec.Q3_FILE]
            rows[4], rows[5] = rows[5], rows[4]  # swap 2026-11 day / night

        self.assert_reconcile_fails(mutate, "Q3: group order mismatch", "ALL/day/night")

    # --- Q2: rename + all fields + group completeness/order -----------------------------------

    def test_q2_retry_rate_change_is_detected(self) -> None:
        def mutate(queries: dict[str, list[dict[str, object]]]) -> None:
            row = next(row for row in queries[rec.Q2_FILE] if row["tool_name"] == "db_schema_migrate")
            row["retry_rate_pct"] = 0

        self.assert_reconcile_fails(mutate, "Q2[high/db_schema_migrate].retry_rate_pct", "MISMATCH")

    def test_q2_retry_spend_cost_change_is_detected(self) -> None:
        def mutate(queries: dict[str, list[dict[str, object]]]) -> None:
            row = next(row for row in queries[rec.Q2_FILE] if row["tool_name"] == "k8s_rollback")
            row["retry_spend_cost_usd"] = 0

        self.assert_reconcile_fails(mutate, "Q2[high/k8s_rollback].retry_spend_cost_usd", "MISMATCH")

    def test_q2_retry_spend_latency_change_is_detected(self) -> None:
        def mutate(queries: dict[str, list[dict[str, object]]]) -> None:
            row = next(row for row in queries[rec.Q2_FILE] if row["tool_name"] == "scale_deployment")
            row["retry_spend_latency_s"] = 0

        self.assert_reconcile_fails(mutate, "Q2[medium/scale_deployment].retry_spend_latency_s", "MISMATCH")

    def test_q2_old_wasted_field_names_are_rejected(self) -> None:
        def mutate(queries: dict[str, list[dict[str, object]]]) -> None:
            row = queries[rec.Q2_FILE][0]
            row["wasted_retry_cost_usd"] = row.pop("retry_spend_cost_usd")

        self.assert_reconcile_fails(
            mutate, "field-set mismatch", "retry_spend_cost_usd", "wasted_retry_cost_usd"
        )

    def test_q2_missing_group_is_detected(self) -> None:
        def mutate(queries: dict[str, list[dict[str, object]]]) -> None:
            queries[rec.Q2_FILE].pop(0)

        self.assert_reconcile_fails(mutate, "Q2: missing group(s)", "high/db_schema_migrate")

    def test_q2_duplicate_group_is_detected(self) -> None:
        def mutate(queries: dict[str, list[dict[str, object]]]) -> None:
            queries[rec.Q2_FILE].append(copy.deepcopy(queries[rec.Q2_FILE][0]))

        self.assert_reconcile_fails(mutate, "Q2: duplicate group(s)", "high/db_schema_migrate")

    def test_q2_extra_group_is_detected(self) -> None:
        def mutate(queries: dict[str, list[dict[str, object]]]) -> None:
            extra = copy.deepcopy(queries[rec.Q2_FILE][-1])
            extra["tool_name"] = "tampered_tool"
            queries[rec.Q2_FILE].append(extra)

        self.assert_reconcile_fails(mutate, "Q2: unexpected extra group(s)", "low/tampered_tool")

    def test_q2_order_is_enforced(self) -> None:
        def mutate(queries: dict[str, list[dict[str, object]]]) -> None:
            rows = queries[rec.Q2_FILE]
            rows[0], rows[1] = rows[1], rows[0]

        self.assert_reconcile_fails(
            mutate, "Q2: group order mismatch", "retry_spend_cost_usd DESC, tool_name ASC"
        )

    # --- Q1 group completeness/order -----------------------------------------------------------

    def test_q1_missing_group_is_detected(self) -> None:
        def mutate(queries: dict[str, list[dict[str, object]]]) -> None:
            queries[rec.Q1_FILE] = [row for row in queries[rec.Q1_FILE] if row["month"] != "2026-10"]

        self.assert_reconcile_fails(mutate, "Q1: missing group(s)", "2026-10")

    def test_q1_duplicate_group_is_detected(self) -> None:
        def mutate(queries: dict[str, list[dict[str, object]]]) -> None:
            queries[rec.Q1_FILE].append(copy.deepcopy(queries[rec.Q1_FILE][0]))

        self.assert_reconcile_fails(mutate, "Q1: duplicate group(s)", "2026-10")

    def test_q1_extra_group_is_detected(self) -> None:
        def mutate(queries: dict[str, list[dict[str, object]]]) -> None:
            extra = copy.deepcopy(queries[rec.Q1_FILE][-1])
            extra["month"] = "2026-12"
            queries[rec.Q1_FILE].append(extra)

        self.assert_reconcile_fails(mutate, "Q1: unexpected extra group(s)", "2026-12")

    def test_q1_order_is_enforced(self) -> None:
        def mutate(queries: dict[str, list[dict[str, object]]]) -> None:
            queries[rec.Q1_FILE].reverse()

        self.assert_reconcile_fails(mutate, "Q1: group order mismatch", "month ascending")

    # --- Q4/Q5 exact field sets and single-row completeness -----------------------------------

    def test_q4_extra_field_is_detected(self) -> None:
        def mutate(queries: dict[str, list[dict[str, object]]]) -> None:
            queries[rec.Q4_FILE][0]["unexpected_field"] = 1

        self.assert_reconcile_fails(mutate, "field-set mismatch", "unexpected_field")

    def test_q4_missing_field_is_detected(self) -> None:
        def mutate(queries: dict[str, list[dict[str, object]]]) -> None:
            del queries[rec.Q4_FILE][0]["cost_saved_usd"]

        self.assert_reconcile_fails(mutate, "field-set mismatch", "cost_saved_usd")

    def test_q4_row_count_is_enforced(self) -> None:
        def mutate(queries: dict[str, list[dict[str, object]]]) -> None:
            queries[rec.Q4_FILE].append(copy.deepcopy(queries[rec.Q4_FILE][0]))

        self.assert_reconcile_fails(mutate, "expected exactly 1 row", "got 2")

    def test_q5_missing_field_is_detected(self) -> None:
        def mutate(queries: dict[str, list[dict[str, object]]]) -> None:
            del queries[rec.Q5_FILE][0]["service"]

        self.assert_reconcile_fails(mutate, "field-set mismatch", "service")

    def test_q5_service_value_change_is_detected(self) -> None:
        def mutate(queries: dict[str, list[dict[str, object]]]) -> None:
            queries[rec.Q5_FILE][0]["service"] = "tampered-service"

        self.assert_reconcile_fails(mutate, "Q5[single row].service", "MISMATCH")

    def test_q5_row_count_is_enforced(self) -> None:
        def mutate(queries: dict[str, list[dict[str, object]]]) -> None:
            queries[rec.Q5_FILE] = []

        self.assert_reconcile_fails(mutate, "expected exactly 1 row", "got 0")

    # --- Referential / schema / top-level completeness ----------------------------------------

    def test_reference_query_set_completeness(self) -> None:
        def missing(queries: dict[str, list[dict[str, object]]]) -> None:
            queries.pop(rec.Q2_FILE)

        self.assert_reconcile_fails(missing, "query-set mismatch", rec.Q2_FILE)

        def extra(queries: dict[str, list[dict[str, object]]]) -> None:
            queries["99_extra_query.sql"] = []

        self.assert_reconcile_fails(extra, "query-set mismatch", "99_extra_query.sql")

    # --- Exhaustive field sweep: every field in every query is actually checked ----------------

    def test_every_reference_field_is_reconciled(self) -> None:
        for query_name, fields in rec.QUERY_FIELDS.items():
            for field in fields:
                with self.subTest(query=query_name, field=field):

                    def mutate(
                        queries: dict[str, list[dict[str, object]]],
                        q: str = query_name,
                        f: str = field,
                    ) -> None:
                        # Rotate across rows so group keys and values on non-first rows are
                        # also perturbed (Q4/Q5 have a single row, so this stays index 0).
                        row = queries[q][fields.index(f) % len(queries[q])]
                        if f in rec.STRING_FIELDS:
                            row[f] = f"tampered-{row[f]}"
                        elif isinstance(row[f], int):
                            row[f] = int(row[f]) + 1000
                        else:
                            row[f] = float(row[f]) + 1000.0

                    with mutated_reference(mutate) as path:
                        with self.assertRaises(AssertionError):
                            rec.reconcile(reference_path=path, quiet=True)


if __name__ == "__main__":
    unittest.main(verbosity=2)
