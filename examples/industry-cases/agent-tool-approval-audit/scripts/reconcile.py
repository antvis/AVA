"""Independent pure-Python (stdlib csv/json/sqlite3 only) reconciliation against AVA DuckDB results.

Coverage
--------
* All five AVA queries are recomputed from the raw CSVs without SQL.
* Q1/Q2/Q3: the expected groups are derived independently from the CSVs and checked against the
  reference rows for missing, extra and duplicate groups plus the expected ordering; every field
  of every group is compared (not just a subset).
* Q4/Q5: exactly one row is expected and the field set must match the reference exactly
  (missing or extra fields fail).
* Q3 P50/P90/P95 use linear interpolation over the sorted waits: ``pos = (n - 1) * q`` and the
  two neighbouring order statistics are interpolated linearly. Seconds and percentages are
  rounded to 2 decimals, USD amounts to 4 decimals and cost-per-success to 5 decimals (half-up,
  matching DuckDB ROUND). Tolerances: counts are exact (0); seconds, percentages and inflation
  factors +/-0.01; 4-decimal USD +/-0.0001; 5-decimal unit cost +/-0.00001.
* Two-month direct increment attribution (retry-spend share of cost growth, approval-wait share
  of latency growth) is recomputed from the CSVs and cross-checked against the Q1/Q2/Q3/Q4
  reference rows.
* Approval referential integrity, run/step timelines and CSV<->SQLite parity are also checked.

``reconcile(reference_path=REF_PATH, quiet=False)`` accepts an injected reference JSON (used by
the negative regression tests in ``test_reconcile.py``); the CLI defaults to the repository
reference file and prints the same summary as before.
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import sqlite3
from collections import Counter, defaultdict
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from typing import Any

CASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = CASE_DIR / "data"
DB_PATH = DATA_DIR / "agent_audit.sqlite"
REF_PATH = CASE_DIR / "results" / "reference_results.json"

Q1_FILE = "01_naive_vs_correct_cost.sql"
Q2_FILE = "02_tool_retry_cost_breakdown.sql"
Q3_FILE = "03_shift_approval_tail_latency.sql"
Q4_FILE = "04_retry_cap_and_shift_policy_impact.sql"
Q5_FILE = "05_single_run_audit.sql"
QUERY_FILES = (Q1_FILE, Q2_FILE, Q3_FILE, Q4_FILE, Q5_FILE)
QUERY_SHORT = {Q1_FILE: "Q1", Q2_FILE: "Q2", Q3_FILE: "Q3", Q4_FILE: "Q4", Q5_FILE: "Q5"}
EXPECTED_TABLES = ("agent_runs", "approvals", "tool_calls")

QUERY_FIELDS: dict[str, tuple[str, ...]] = {
    Q1_FILE: (
        "month",
        "total_runs",
        "naive_joined_rows",
        "success_rate_pct",
        "naive_orch_cost_usd",
        "true_orch_cost_usd",
        "orch_inflation_factor",
        "true_tool_cost_usd",
        "true_total_cost_usd",
        "avg_cost_per_run_usd",
        "avg_e2e_latency_s",
    ),
    Q2_FILE: (
        "risk_tier",
        "tool_name",
        "is_idempotent",
        "total_calls",
        "retry_calls",
        "retry_rate_pct",
        "retry_spend_latency_s",
        "retry_spend_cost_usd",
        "share_of_retry_spend_pct",
    ),
    Q3_FILE: (
        "month",
        "shift_group",
        "approval_count",
        "approved_pct",
        "timed_out_pct",
        "p50_wait_s",
        "p90_wait_s",
        "p95_wait_s",
        "total_wait_s",
    ),
    Q4_FILE: (
        "baseline_total_cost_usd",
        "simulated_total_cost_usd",
        "cost_saved_usd",
        "cost_saved_pct",
        "baseline_total_latency_s",
        "simulated_total_latency_s",
        "latency_saved_s",
        "latency_saved_pct",
        "baseline_total_runs",
        "baseline_success_runs",
        "simulated_success_runs",
        "baseline_success_rate_pct",
        "simulated_success_rate_pct",
        "baseline_cost_per_success_usd",
        "simulated_cost_per_success_usd",
        "cost_per_success_change_pct",
        "runs_with_retry_breaker",
        "excluded_call_rows",
        "excluded_post_breaker_call_rows",
        "late_success_calls_excluded",
    ),
    Q5_FILE: (
        "run_id",
        "service",
        "shift",
        "status",
        "call_rows",
        "retry_rows",
        "approval_rows",
        "true_orch_cost_usd",
        "naive_orch_cost_usd",
        "true_tool_cost_usd",
        "retry_tool_cost_usd",
        "true_total_cost_usd",
        "true_e2e_latency_s",
    ),
}

STRING_FIELDS = {
    "month",
    "risk_tier",
    "tool_name",
    "shift_group",
    "run_id",
    "service",
    "shift",
    "status",
}

# Field-level tolerances (see module docstring). Counts are exact; seconds / percentages /
# inflation factors +/-0.01; 4-dp USD +/-0.0001; 5-dp cost per success +/-0.00001.
FIELD_TOLERANCES: dict[str, float] = {
    # exact integer counts
    "total_runs": 0,
    "naive_joined_rows": 0,
    "is_idempotent": 0,
    "total_calls": 0,
    "retry_calls": 0,
    "approval_count": 0,
    "call_rows": 0,
    "retry_rows": 0,
    "approval_rows": 0,
    "baseline_total_runs": 0,
    "baseline_success_runs": 0,
    "simulated_success_runs": 0,
    "runs_with_retry_breaker": 0,
    "excluded_call_rows": 0,
    "excluded_post_breaker_call_rows": 0,
    "late_success_calls_excluded": 0,
    # percentages / 2-dp ratios
    "success_rate_pct": 0.01,
    "orch_inflation_factor": 0.01,
    "retry_rate_pct": 0.01,
    "share_of_retry_spend_pct": 0.01,
    "approved_pct": 0.01,
    "timed_out_pct": 0.01,
    "cost_saved_pct": 0.01,
    "latency_saved_pct": 0.01,
    "baseline_success_rate_pct": 0.01,
    "simulated_success_rate_pct": 0.01,
    "cost_per_success_change_pct": 0.01,
    # 2-dp seconds
    "avg_e2e_latency_s": 0.01,
    "retry_spend_latency_s": 0.01,
    "p50_wait_s": 0.01,
    "p90_wait_s": 0.01,
    "p95_wait_s": 0.01,
    "total_wait_s": 0.01,
    "baseline_total_latency_s": 0.01,
    "simulated_total_latency_s": 0.01,
    "latency_saved_s": 0.01,
    "true_e2e_latency_s": 0.01,
    # 4-dp USD
    "naive_orch_cost_usd": 0.0001,
    "true_orch_cost_usd": 0.0001,
    "true_tool_cost_usd": 0.0001,
    "true_total_cost_usd": 0.0001,
    "avg_cost_per_run_usd": 0.0001,
    "retry_spend_cost_usd": 0.0001,
    "retry_tool_cost_usd": 0.0001,
    "baseline_total_cost_usd": 0.0001,
    "simulated_total_cost_usd": 0.0001,
    "cost_saved_usd": 0.0001,
    # 5-dp USD per successful run
    "baseline_cost_per_success_usd": 0.00001,
    "simulated_cost_per_success_usd": 0.00001,
}

_ALL_FIELDS = {field for fields in QUERY_FIELDS.values() for field in fields}
_MISSING_TOLERANCES = sorted(_ALL_FIELDS - STRING_FIELDS - set(FIELD_TOLERANCES))
if _MISSING_TOLERANCES:
    raise RuntimeError(f"internal config error: missing tolerances for {_MISSING_TOLERANCES}")

# Fixed-SEED expectations that guard against silently changing the groups / values quoted in docs.
EXPECTED_Q1_GROUPS = ["2026-10", "2026-11"]
EXPECTED_Q2_ORDER = [
    ("high", "db_schema_migrate"),
    ("high", "k8s_rollback"),
    ("medium", "scale_deployment"),
    ("low", "read_metrics"),
    ("low", "query_logs"),
    ("low", "search_runbook"),
]
EXPECTED_Q3_GROUPS = [
    ("2026-10", "ALL"),
    ("2026-10", "day"),
    ("2026-10", "night"),
    ("2026-11", "ALL"),
    ("2026-11", "day"),
    ("2026-11", "night"),
]
Q3_SHIFT_RANK = {"ALL": 0, "day": 1, "night": 2}
EXPECTED_Q3_NOV_NIGHT = {
    "approval_count": 32,
    "timed_out_count": 6,
    "timed_out_pct": 18.75,
    "p50_wait_s": 55.56,
    "p90_wait_s": 304.73,
    "p95_wait_s": 318.50,
    "total_wait_s": 4690.07,
}

# Two-month direct increment attribution (both months have 300 runs).
EXPECTED_INCREMENT = {
    "oct_total_cost_usd": 10.8269,
    "nov_total_cost_usd": 15.5655,
    "total_cost_delta_usd": 4.7386,
    "oct_retry_spend_usd": 0.3712,
    "nov_retry_spend_usd": 4.3228,
    "retry_spend_delta_usd": 3.9516,
    "retry_spend_share_of_cost_delta_pct": 83.39,
    "other_cost_delta_usd": 0.7870,
    "oct_total_latency_s": 5219.89,
    "nov_total_latency_s": 14209.74,
    "total_latency_delta_s": 8989.85,
    "oct_approval_wait_s": 1298.79,
    "nov_approval_wait_s": 6715.83,
    "approval_wait_delta_s": 5417.04,
    "approval_wait_share_of_latency_delta_pct": 60.26,
    "other_latency_delta_s": 3572.81,
}

# Headline expectations for the fixed-SEED dataset under the reviewer-approved policy replay.
EXPECTED_Q4_HEADLINE = {
    "baseline_total_cost_usd": 15.5655,
    "simulated_total_cost_usd": 12.8059,
    "baseline_total_latency_s": 14209.74,
    "simulated_total_latency_s": 10291.13,
    "baseline_success_runs": 258,
    "simulated_success_runs": 201,
    "baseline_success_rate_pct": 86.0,
    "simulated_success_rate_pct": 67.0,
    "baseline_cost_per_success_usd": 0.06033,
    "simulated_cost_per_success_usd": 0.06371,
    "excluded_post_breaker_call_rows": 26,
    "late_success_calls_excluded": 58,
}


def load_csv(name: str) -> list[dict[str, str]]:
    with (DATA_DIR / name).open("r", encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def round_half_up(value: float, digits: int) -> float:
    """Round like DuckDB ROUND (half away from zero) to a fixed number of decimals."""
    quantum = Decimal(1).scaleb(-digits)
    return float(Decimal(str(value)).quantize(quantum, rounding=ROUND_HALF_UP))


def quantile_linear(values: list[float], q: float) -> float:
    """Linear-interpolated quantile: pos = (n - 1) * q, interpolate neighbouring values."""
    if not 0.0 <= q <= 1.0:
        fail(f"quantile q out of range: {q}")
    if not values:
        fail("cannot compute a quantile of an empty sample")
    ordered = sorted(float(v) for v in values)
    pos = (len(ordered) - 1) * q
    lower = math.floor(pos)
    upper = math.ceil(pos)
    if lower == upper:
        return ordered[lower]
    fraction = pos - lower
    return ordered[lower] + (ordered[upper] - ordered[lower]) * fraction


def assert_close(label: str, actual: float, expected: float, tol: float = 0.001) -> None:
    if isinstance(expected, bool) or not isinstance(expected, (int, float)):
        fail(f"MISMATCH [{label}]: expected a numeric reference value, got {expected!r}")
    diff = abs(float(actual) - float(expected))
    if not math.isfinite(diff) or diff > tol:
        fail(f"MISMATCH [{label}]: python={actual} vs ava={expected} (diff={diff}, tol={tol})")


def compare_field(label: str, field: str, actual: Any, expected: Any) -> None:
    if field in STRING_FIELDS:
        if actual != expected:
            fail(f"MISMATCH [{label}]: python={actual!r} vs ava={expected!r}")
        return
    assert_close(label, actual, expected, FIELD_TOLERANCES[field])


def fail(message: str) -> None:
    raise AssertionError(message)


def _emit(message: str, quiet: bool) -> None:
    if not quiet:
        print(message)


def _check_row_fields(query_name: str, row: dict[str, Any], row_label: str) -> None:
    expected_fields = QUERY_FIELDS[query_name]
    missing = [field for field in expected_fields if field not in row]
    extra = [field for field in row if field not in expected_fields]
    if missing or extra:
        fail(f"{QUERY_SHORT[query_name]}[{row_label}]: field-set mismatch: missing={missing}, extra={extra}")


def _row_label(query_name: str, row: dict[str, Any]) -> str:
    if query_name == Q1_FILE:
        return str(row["month"])
    if query_name == Q2_FILE:
        return f"{row['risk_tier']}/{row['tool_name']}"
    if query_name == Q3_FILE:
        return f"{row['month']}/{row['shift_group']}"
    raise RuntimeError(f"no group label for {query_name}")


def _check_group_completeness(
    query_name: str, actual_labels: list[str], expected_labels: list[str], order_rule: str
) -> None:
    short = QUERY_SHORT[query_name]
    duplicates = sorted(label for label, count in Counter(actual_labels).items() if count > 1)
    if duplicates:
        fail(f"{short}: duplicate group(s): {duplicates}")
    actual_set = set(actual_labels)
    expected_set = set(expected_labels)
    missing = [label for label in expected_labels if label not in actual_set]
    if missing:
        fail(f"{short}: missing group(s): {missing}")
    extra = [label for label in dict.fromkeys(actual_labels) if label not in expected_set]
    if extra:
        fail(f"{short}: unexpected extra group(s): {extra}")
    if actual_labels != expected_labels:
        fail(
            f"{short}: group order mismatch ({order_rule}): "
            f"expected={expected_labels}, got={actual_labels}"
        )


def check_integrity(
    runs: list[dict[str, str]],
    calls: list[dict[str, str]],
    approvals: list[dict[str, str]],
    quiet: bool = False,
) -> dict[str, int]:
    """Validate references, approval links and run/step timelines straight from the CSVs."""
    run_by_id = {r["run_id"]: r for r in runs}
    if len(run_by_id) != len(runs):
        fail("agent_runs: duplicate run_id")

    call_by_id: dict[str, dict[str, str]] = {}
    calls_by_run: dict[str, list[dict[str, str]]] = defaultdict(list)
    for c in calls:
        cid, rid = c["call_id"], c["run_id"]
        if cid in call_by_id:
            fail(f"tool_calls: duplicate call_id {cid}")
        if rid not in run_by_id:
            fail(f"tool_calls: {cid} references unknown run_id {rid}")
        if int(c["step_no"]) < 1 or int(c["attempt_no"]) < 1:
            fail(f"tool_calls: {cid} has non-positive step_no/attempt_no")
        if c["status"] not in {"ok", "timeout", "error"}:
            fail(f"tool_calls: {cid} has unknown status {c['status']}")
        call_by_id[cid] = c
        calls_by_run[rid].append(c)

    first_call_by_step: dict[tuple[str, int], str] = {}
    last_step_by_run: dict[str, int] = {}
    for rid, cs in calls_by_run.items():
        if [c["call_id"] for c in cs] != sorted(c["call_id"] for c in cs):
            fail(f"tool_calls: call order is not monotonic within run {rid}")
        by_step: dict[int, list[dict[str, str]]] = defaultdict(list)
        for c in cs:
            by_step[int(c["step_no"])].append(c)
        steps = sorted(by_step)
        if steps != list(range(1, len(steps) + 1)):
            fail(f"tool_calls: non-contiguous step_no in {rid}: {steps}")
        for step, step_calls in by_step.items():
            if [int(c["attempt_no"]) for c in step_calls] != list(range(1, len(step_calls) + 1)):
                fail(f"tool_calls: non-contiguous attempt_no in {rid} step {step}")
            if any(c["status"] == "ok" for c in step_calls[:-1]):
                fail(f"tool_calls: an intermediate attempt succeeded in {rid} step {step}")
            if step_calls[-1]["status"] not in {"ok", "error"}:
                fail(f"tool_calls: last attempt did not finish in {rid} step {step}")
            first_call_by_step[(rid, step)] = step_calls[0]["call_id"]
            if step_calls[0]["attempt_no"] != "1":
                fail(f"tool_calls: first call of {rid} step {step} is not attempt 1")
        last_step_by_run[rid] = steps[-1]

    approval_step: dict[str, int] = {}
    approvals_by_run: dict[str, list[dict[str, str]]] = defaultdict(list)
    decisions: Counter[str] = Counter()
    for a in approvals:
        aid, rid = a["approval_id"], a["run_id"]
        if rid not in run_by_id:
            fail(f"approvals: {aid} references unknown run_id {rid}")
        if a["decision"] not in {"approved", "rejected", "timed_out"}:
            fail(f"approvals: {aid} has unknown decision {a['decision']}")
        if a["shift"] != run_by_id[rid]["shift"]:
            fail(f"approvals: {aid} shift {a['shift']} != run shift {run_by_id[rid]['shift']}")
        cid = a["call_id"]
        if a["decision"] == "approved":
            if not cid:
                fail(f"approvals: approved {aid} has an empty call_id")
            if cid not in call_by_id:
                fail(f"approvals: approved {aid} references missing call_id {cid!r}")
            c = call_by_id[cid]
            if c["run_id"] != rid:
                fail(f"approvals: {aid} ({rid}) references call {cid} of another run {c['run_id']}")
            step = int(c["step_no"])
            if int(c["attempt_no"]) != 1 or first_call_by_step.get((rid, step)) != cid:
                fail(f"approvals: {aid} does not point to the first call of {rid} step {step}")
            if c["risk_tier"] != "high":
                fail(f"approvals: {aid} points to non-high-risk call {cid}")
        else:
            if cid != "":
                fail(f"approvals: unexecuted {aid} ({a['decision']}) must have empty call_id, got {cid!r}")
            step = last_step_by_run.get(rid, 0) + 1
        approval_step[aid] = step
        approvals_by_run[rid].append(a)
        decisions[a["decision"]] += 1

    for rid, r in run_by_id.items():
        cs = calls_by_run.get(rid, [])
        apps = approvals_by_run.get(rid, [])
        app_steps = [approval_step[a["approval_id"]] for a in apps]
        if len(set(app_steps)) != len(app_steps):
            fail(f"approvals: multiple approvals on the same step of {rid}")
        outcomes: list[str] = []
        for step in range(1, last_step_by_run.get(rid, 0) + 1):
            step_calls = [c for c in cs if int(c["step_no"]) == step]
            outcomes.append(step_calls[-1]["status"])
        aborted = [a for a in apps if a["decision"] in {"rejected", "timed_out"}]
        if len(aborted) > 1:
            fail(f"approvals: multiple rejected/timed_out approvals in {rid}")
        if aborted:
            if any(o != "ok" for o in outcomes):
                fail(f"agent_runs: {rid} aborted after a non-ok step")
            if r["status"] != "aborted":
                fail(f"agent_runs: {rid} has an aborted approval but status={r['status']}")
            if approval_step[aborted[0]["approval_id"]] != last_step_by_run.get(rid, 0) + 1:
                fail(f"approvals: aborted approval is not the first unexecuted step in {rid}")
        else:
            if r["status"] == "aborted":
                fail(f"agent_runs: {rid} is aborted but has no rejected/timed_out approval")
            if any(o != "ok" for o in outcomes[:-1]):
                fail(f"agent_runs: {rid} continued after a failed step")
            expected = "succeeded" if outcomes and outcomes[-1] == "ok" else "failed"
            if r["status"] != expected:
                fail(f"agent_runs: {rid} status={r['status']} but timeline implies {expected}")

    linked = sum(1 for a in approvals if a["call_id"])
    unlinked = sum(1 for a in approvals if not a["call_id"])
    if unlinked != decisions["rejected"] + decisions["timed_out"]:
        fail(f"approvals: {unlinked} empty call_ids != rejected+timed_out count")
    _emit(
        f"Integrity OK: {len(runs)} runs / {len(calls)} calls / {len(approvals)} approvals; "
        f"{linked} non-empty approval call_ids all point to the first call of the same run+step; "
        f"{unlinked} unexecuted approvals (rejected={decisions['rejected']}, timed_out={decisions['timed_out']}) have empty call_id.",
        quiet,
    )
    return {"linked": linked, "unlinked": unlinked}


def _same_value(csv_value: str, db_value: object) -> bool:
    if csv_value == "" and db_value in ("", None):
        return True
    try:
        return abs(float(csv_value) - float(db_value)) < 1e-9
    except (TypeError, ValueError):
        return csv_value == ("" if db_value is None else str(db_value))


def check_sqlite(
    runs: list[dict[str, str]],
    calls: list[dict[str, str]],
    approvals: list[dict[str, str]],
    quiet: bool = False,
) -> None:
    """The packaged SQLite database must mirror the CSVs exactly and satisfy the same rules."""
    conn = sqlite3.connect(DB_PATH)
    try:
        if conn.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            fail("sqlite: integrity_check failed")
        if conn.execute("PRAGMA foreign_key_check").fetchall():
            fail("sqlite: foreign_key_check failed")
        for table, rows, pk in (
            ("agent_runs", runs, "run_id"),
            ("tool_calls", calls, "call_id"),
            ("approvals", approvals, "approval_id"),
        ):
            cur = conn.execute(f"SELECT * FROM {table} ORDER BY {pk}")
            columns = [d[0] for d in cur.description]
            db_by_pk = {str(row[0]): dict(zip(columns, row)) for row in cur.fetchall()}
            csv_by_pk = {r[pk]: r for r in rows}
            if set(db_by_pk) != set(csv_by_pk):
                fail(f"sqlite: {table} primary keys differ from CSV")
            for key, csv_row in csv_by_pk.items():
                for col in columns:
                    if not _same_value(csv_row[col], db_by_pk[key][col]):
                        fail(
                            f"sqlite/CSV mismatch {table}.{col} [{key}]: "
                            f"csv={csv_row[col]!r} db={db_by_pk[key][col]!r}"
                        )
        broken = conn.execute(
            """
            SELECT COUNT(*) FROM approvals a
            LEFT JOIN tool_calls c ON c.call_id = a.call_id
            WHERE COALESCE(a.call_id, '') <> ''
              AND (c.call_id IS NULL OR c.run_id <> a.run_id)
            """
        ).fetchone()[0]
        if broken:
            fail(f"sqlite: {broken} non-empty approvals.call_id references are broken")
        bad_first = conn.execute(
            """
            SELECT COUNT(*) FROM approvals a
            JOIN tool_calls c ON c.call_id = a.call_id
            WHERE COALESCE(a.call_id, '') <> ''
              AND (
                  a.decision <> 'approved'
                  OR c.attempt_no <> 1
                  OR c.call_id <> (
                      SELECT c2.call_id FROM tool_calls c2
                      WHERE c2.run_id = c.run_id AND c2.step_no = c.step_no
                      ORDER BY c2.attempt_no LIMIT 1
                  )
              )
            """
        ).fetchone()[0]
        if bad_first:
            fail(f"sqlite: {bad_first} approval links are not a same-run first call")
        shift_mismatch = conn.execute(
            "SELECT COUNT(*) FROM approvals a JOIN agent_runs r ON r.run_id = a.run_id WHERE a.shift <> r.shift"
        ).fetchone()[0]
        if shift_mismatch:
            fail(f"sqlite: {shift_mismatch} approval shifts differ from their run")
        empty_rows = conn.execute(
            "SELECT decision, COUNT(*) FROM approvals WHERE COALESCE(call_id, '') = '' GROUP BY decision"
        ).fetchall()
        expected_empty = dict(Counter(a["decision"] for a in approvals if not a["call_id"]))
        if dict(empty_rows) != expected_empty:
            fail(f"sqlite: empty approval call_ids by decision {dict(empty_rows)} != CSV {expected_empty}")
    finally:
        conn.close()
    _emit("SQLite mirror OK: agent_audit.sqlite exactly matches the 3 CSVs and passes reference checks.", quiet)


def compute_expected_q1(
    runs: list[dict[str, str]],
    calls_by_run: dict[str, list[dict[str, str]]],
    apps_by_run: dict[str, list[dict[str, str]]],
) -> dict[str, dict[str, Any]]:
    months = sorted({r["month"] for r in runs})
    if months != EXPECTED_Q1_GROUPS:
        fail(f"Q1: expected month groups {EXPECTED_Q1_GROUPS}, derived {months}")
    expected: dict[str, dict[str, Any]] = {}
    for month in months:
        month_runs = [r for r in runs if r["month"] == month]
        naive_rows = sum(max(1, len(calls_by_run.get(r["run_id"], []))) for r in month_runs)
        raw_naive_orch = sum(
            float(r["orchestration_cost_usd"]) * max(1, len(calls_by_run.get(r["run_id"], [])))
            for r in month_runs
        )
        raw_orch = sum(float(r["orchestration_cost_usd"]) for r in month_runs)
        raw_tool = sum(
            float(c["tool_cost_usd"]) for r in month_runs for c in calls_by_run.get(r["run_id"], [])
        )
        raw_total = raw_orch + raw_tool
        raw_e2e = sum(
            float(r["base_llm_latency_s"])
            + sum(float(c["exec_latency_s"]) for c in calls_by_run.get(r["run_id"], []))
            + sum(float(a["wait_seconds"]) for a in apps_by_run.get(r["run_id"], []))
            for r in month_runs
        ) / len(month_runs)
        success_count = sum(1 for r in month_runs if r["status"] == "succeeded")
        naive_orch = round_half_up(raw_naive_orch, 4)
        true_orch = round_half_up(raw_orch, 4)
        expected[month] = {
            "month": month,
            "total_runs": len(month_runs),
            "naive_joined_rows": naive_rows,
            "success_rate_pct": round_half_up(100.0 * success_count / len(month_runs), 2),
            "naive_orch_cost_usd": naive_orch,
            "true_orch_cost_usd": true_orch,
            "orch_inflation_factor": round_half_up(naive_orch / true_orch, 2),
            "true_tool_cost_usd": round_half_up(raw_tool, 4),
            "true_total_cost_usd": round_half_up(raw_total, 4),
            "avg_cost_per_run_usd": round_half_up(raw_total / len(month_runs), 4),
            "avg_e2e_latency_s": round_half_up(raw_e2e, 2),
        }
    return expected


def compute_expected_q2(
    runs: list[dict[str, str]], calls: list[dict[str, str]]
) -> dict[str, dict[str, Any]]:
    nov_run_ids = {r["run_id"] for r in runs if r["month"] == "2026-11"}
    nov_calls = [c for c in calls if c["run_id"] in nov_run_ids]
    total_retry_spend = sum(float(c["tool_cost_usd"]) for c in nov_calls if int(c["attempt_no"]) > 1)

    grouped: dict[tuple[str, str], list[dict[str, str]]] = defaultdict(list)
    for c in nov_calls:
        grouped[(c["risk_tier"], c["tool_name"])].append(c)

    rows: dict[str, dict[str, Any]] = {}
    for (risk_tier, tool_name), tool_calls in grouped.items():
        retry_calls = [c for c in tool_calls if int(c["attempt_no"]) > 1]
        raw_spend_cost = sum(float(c["tool_cost_usd"]) for c in retry_calls)
        raw_spend_latency = sum(float(c["exec_latency_s"]) for c in retry_calls)
        rows[f"{risk_tier}/{tool_name}"] = {
            "risk_tier": risk_tier,
            "tool_name": tool_name,
            "is_idempotent": max(int(c["is_idempotent"]) for c in tool_calls),
            "total_calls": len(tool_calls),
            "retry_calls": len(retry_calls),
            "retry_rate_pct": round_half_up(100.0 * len(retry_calls) / len(tool_calls), 2),
            "retry_spend_latency_s": round_half_up(raw_spend_latency, 2),
            "retry_spend_cost_usd": round_half_up(raw_spend_cost, 4),
            "share_of_retry_spend_pct": round_half_up(100.0 * raw_spend_cost / total_retry_spend, 2),
        }

    ordered = sorted(
        rows.items(), key=lambda item: (-item[1]["retry_spend_cost_usd"], item[1]["tool_name"])
    )
    derived_order = [(row["risk_tier"], row["tool_name"]) for _, row in ordered]
    if derived_order != EXPECTED_Q2_ORDER:
        fail(f"Q2: expected retry-spend DESC / tool_name ASC order {EXPECTED_Q2_ORDER}, derived {derived_order}")
    return dict(ordered)


def compute_expected_q3(
    runs: list[dict[str, str]], approvals: list[dict[str, str]]
) -> dict[str, dict[str, Any]]:
    run_by_id = {r["run_id"]: r for r in runs}
    months = sorted({r["month"] for r in runs})
    expected: dict[str, dict[str, Any]] = {}
    for month in months:
        month_apps = [a for a in approvals if run_by_id[a["run_id"]]["month"] == month]
        shifts = sorted({a["shift"] for a in month_apps}, key=lambda s: Q3_SHIFT_RANK.get(s, 99))
        groups: list[tuple[str, list[dict[str, str]]]] = [("ALL", month_apps)]
        groups += [(shift, [a for a in month_apps if a["shift"] == shift]) for shift in shifts]
        for shift_group, subset in groups:
            waits = [float(a["wait_seconds"]) for a in subset]
            count = len(subset)
            approved_count = sum(1 for a in subset if a["decision"] == "approved")
            timed_out_count = sum(1 for a in subset if a["decision"] == "timed_out")
            expected[f"{month}/{shift_group}"] = {
                "month": month,
                "shift_group": shift_group,
                "approval_count": count,
                "approved_pct": round_half_up(100.0 * approved_count / count, 2),
                "timed_out_pct": round_half_up(100.0 * timed_out_count / count, 2),
                "p50_wait_s": round_half_up(quantile_linear(waits, 0.50), 2),
                "p90_wait_s": round_half_up(quantile_linear(waits, 0.90), 2),
                "p95_wait_s": round_half_up(quantile_linear(waits, 0.95), 2),
                "total_wait_s": round_half_up(sum(waits), 2),
            }
    derived_groups = [
        (row["month"], row["shift_group"]) for row in expected.values()
    ]
    if derived_groups != EXPECTED_Q3_GROUPS:
        fail(f"Q3: expected groups/order {EXPECTED_Q3_GROUPS}, derived {derived_groups}")
    return expected


def reconcile_grouped(
    query_name: str,
    expected_rows: dict[str, dict[str, Any]],
    reference_rows: Any,
    order_rule: str,
    quiet: bool = False,
) -> None:
    """Compare a grouped query row-by-row/all-fields, including missing/extra/duplicate groups."""
    short = QUERY_SHORT[query_name]
    if not isinstance(reference_rows, list):
        fail(f"{short}: reference value must be a list of rows, got {type(reference_rows).__name__}")
    labels: list[str] = []
    for index, row in enumerate(reference_rows):
        if not isinstance(row, dict):
            fail(f"{short}[row {index}]: reference row must be an object, got {type(row).__name__}")
        _check_row_fields(query_name, row, f"row {index}")
        labels.append(_row_label(query_name, row))

    expected_labels = list(expected_rows.keys())
    _check_group_completeness(query_name, labels, expected_labels, order_rule)

    reference_by_label = {label: row for label, row in zip(labels, reference_rows)}
    for label in expected_labels:
        expected_row = expected_rows[label]
        reference_row = reference_by_label[label]
        for field in QUERY_FIELDS[query_name]:
            compare_field(
                f"{short}[{label}].{field}",
                field,
                expected_row[field],
                reference_row[field],
            )
    _emit(
        f"{short} OK: {len(expected_labels)} groups in expected order ({order_rule}); "
        f"all {len(QUERY_FIELDS[query_name])} fields per group verified; no missing/extra/duplicate groups.",
        quiet,
    )


def check_q3_nov_night(
    expected_q3: dict[str, dict[str, Any]],
    runs: list[dict[str, str]],
    approvals: list[dict[str, str]],
    quiet: bool = False,
) -> None:
    """Explicit reviewer-requested check of the 2026-11 night-shift Tail metrics."""
    run_by_id = {r["run_id"]: r for r in runs}
    night_apps = [
        a
        for a in approvals
        if run_by_id[a["run_id"]]["month"] == "2026-11" and a["shift"] == "night"
    ]
    timed_out_count = sum(1 for a in night_apps if a["decision"] == "timed_out")
    if len(night_apps) != EXPECTED_Q3_NOV_NIGHT["approval_count"]:
        fail(f"Q3[2026-11/night]: approval_count={len(night_apps)} != 32")
    if timed_out_count != EXPECTED_Q3_NOV_NIGHT["timed_out_count"]:
        fail(f"Q3[2026-11/night]: timed_out_count={timed_out_count} != 6")

    row = expected_q3["2026-11/night"]
    for field, expected in EXPECTED_Q3_NOV_NIGHT.items():
        if field == "timed_out_count":
            continue
        compare_field(f"Q3[2026-11/night].{field}", field, row[field], expected)

    waits = sorted(float(a["wait_seconds"]) for a in night_apps)
    pos = (len(waits) - 1) * 0.95
    lower_value, upper_value = waits[int(math.floor(pos))], waits[int(math.ceil(pos))]
    _emit(
        "Q3 explicit check [2026-11/night]: 32 approvals, 6 timed_out (18.75%), "
        "P50=55.56 s, P90=304.73 s, P95=318.50 s, total_wait=4690.07 s; "
        f"P95 = {lower_value:.2f} + 0.45 * ({upper_value:.2f} - {lower_value:.2f}) "
        f"= {quantile_linear(waits, 0.95):.3f} -> 318.50 s.",
        quiet,
    )


def replay_q4(
    runs: list[dict[str, str]],
    calls: list[dict[str, str]],
    approvals: list[dict[str, str]],
    quiet: bool = False,
) -> dict[str, float]:
    """Replay Nov 2026 with a cap of 2 attempts per step and a 120 s night-wait cap."""
    run_by_id = {r["run_id"]: r for r in runs}
    calls_by_run: dict[str, list[dict[str, str]]] = defaultdict(list)
    call_by_id: dict[str, dict[str, str]] = {}
    for c in calls:
        calls_by_run[c["run_id"]].append(c)
        call_by_id[c["call_id"]] = c

    nov_runs = [r for r in runs if r["month"] == "2026-11"]
    nov_run_ids = {r["run_id"] for r in nov_runs}
    nov_calls = [c for c in calls if c["run_id"] in nov_run_ids]
    nov_apps = [a for a in approvals if a["run_id"] in nov_run_ids]

    # First step in each run whose original attempt count went past 2.
    breaker_step: dict[str, int] = {}
    for r in nov_runs:
        attempts_by_step: dict[int, list[int]] = defaultdict(list)
        for c in calls_by_run.get(r["run_id"], []):
            attempts_by_step[int(c["step_no"])].append(int(c["attempt_no"]))
        over_cap = sorted(step for step, attempts in attempts_by_step.items() if max(attempts) > 2)
        if over_cap:
            breaker_step[r["run_id"]] = over_cap[0]

    def approval_step(a: dict[str, str]) -> int:
        if a["call_id"]:
            return int(call_by_id[a["call_id"]]["step_no"])
        steps = [int(c["step_no"]) for c in calls_by_run.get(a["run_id"], [])]
        return max(steps, default=0) + 1

    kept_call_ids: set[str] = set()
    for c in nov_calls:
        breaker = breaker_step.get(c["run_id"])
        if (
            breaker is None
            or int(c["step_no"]) < breaker
            or (int(c["step_no"]) == breaker and int(c["attempt_no"]) <= 2)
        ):
            kept_call_ids.add(c["call_id"])
    kept_calls = [c for c in nov_calls if c["call_id"] in kept_call_ids]
    excluded_calls = [c for c in nov_calls if c["call_id"] not in kept_call_ids]
    kept_apps = [
        a
        for a in nov_apps
        if breaker_step.get(a["run_id"]) is None or approval_step(a) <= breaker_step[a["run_id"]]
    ]
    post_breaker_excluded = [
        c
        for c in excluded_calls
        if breaker_step.get(c["run_id"]) is not None and int(c["step_no"]) > breaker_step[c["run_id"]]
    ]
    over_cap_excluded = [
        c
        for c in excluded_calls
        if breaker_step.get(c["run_id"]) is not None
        and int(c["step_no"]) == breaker_step[c["run_id"]]
        and int(c["attempt_no"]) > 2
    ]
    late_success_calls = [c for c in nov_calls if int(c["attempt_no"]) >= 3 and c["status"] == "ok"]

    raw_base_cost = sum(float(r["orchestration_cost_usd"]) for r in nov_runs) + sum(
        float(c["tool_cost_usd"]) for c in nov_calls
    )
    raw_sim_cost = sum(float(r["orchestration_cost_usd"]) for r in nov_runs) + sum(
        float(c["tool_cost_usd"]) for c in kept_calls
    )
    raw_base_lat = (
        sum(float(r["base_llm_latency_s"]) for r in nov_runs)
        + sum(float(c["exec_latency_s"]) for c in nov_calls)
        + sum(float(a["wait_seconds"]) for a in nov_apps)
    )
    raw_sim_lat = (
        sum(float(r["base_llm_latency_s"]) for r in nov_runs)
        + sum(float(c["exec_latency_s"]) for c in kept_calls)
        + sum(
            min(120.0, float(a["wait_seconds"])) if a["shift"] == "night" else float(a["wait_seconds"])
            for a in kept_apps
        )
    )

    base_success_runs = sum(1 for r in nov_runs if r["status"] == "succeeded")
    sim_success_runs = sum(
        1 for r in nov_runs if r["status"] == "succeeded" and r["run_id"] not in breaker_step
    )

    computed: dict[str, Any] = {
        "baseline_total_cost_usd": round_half_up(raw_base_cost, 4),
        "simulated_total_cost_usd": round_half_up(raw_sim_cost, 4),
        "cost_saved_usd": round_half_up(raw_base_cost - raw_sim_cost, 4),
        "cost_saved_pct": round_half_up(100.0 * (raw_base_cost - raw_sim_cost) / raw_base_cost, 2),
        "baseline_total_latency_s": round_half_up(raw_base_lat, 2),
        "simulated_total_latency_s": round_half_up(raw_sim_lat, 2),
        "latency_saved_s": round_half_up(raw_base_lat - raw_sim_lat, 2),
        "latency_saved_pct": round_half_up(100.0 * (raw_base_lat - raw_sim_lat) / raw_base_lat, 2),
        "baseline_total_runs": len(nov_runs),
        "baseline_success_runs": base_success_runs,
        "simulated_success_runs": sim_success_runs,
        "baseline_success_rate_pct": round_half_up(100.0 * base_success_runs / len(nov_runs), 2),
        "simulated_success_rate_pct": round_half_up(100.0 * sim_success_runs / len(nov_runs), 2),
        "baseline_cost_per_success_usd": round_half_up(raw_base_cost / base_success_runs, 5),
        "simulated_cost_per_success_usd": round_half_up(raw_sim_cost / sim_success_runs, 5),
        "cost_per_success_change_pct": round_half_up(
            100.0 * ((raw_sim_cost / sim_success_runs) / (raw_base_cost / base_success_runs) - 1.0), 2
        ),
        "runs_with_retry_breaker": len(breaker_step),
        "excluded_call_rows": len(excluded_calls),
        "excluded_post_breaker_call_rows": len(post_breaker_excluded),
        "late_success_calls_excluded": len(late_success_calls),
    }

    # Diagnostics behind the headline numbers and the reviewer-requested correction.
    late_by_run = Counter(c["run_id"] for c in late_success_calls)
    if len(late_success_calls) != 58 or len(late_by_run) != 58 or max(late_by_run.values()) != 1:
        fail(
            "Q4: expected 58 late successful calls spread over 58 distinct runs (one per run), "
            f"got calls={len(late_success_calls)} runs={len(late_by_run)}"
        )
    succeeded_late_runs = {rid for rid in late_by_run if run_by_id[rid]["status"] == "succeeded"}
    failed_late_runs = sorted(rid for rid in late_by_run if run_by_id[rid]["status"] != "succeeded")
    if len(succeeded_late_runs) != 57 or failed_late_runs != ["run_0536"]:
        fail("Q4: expected 57 late-attempt successes in originally-succeeded runs + run_0536 (failed)")
    lost_success_runs = sorted(
        r["run_id"] for r in nov_runs if r["status"] == "succeeded" and r["run_id"] in breaker_step
    )
    if len(lost_success_runs) != 57 or base_success_runs - sim_success_runs != 57:
        fail("Q4: exactly 57 originally-succeeded runs must lose success under the 2-attempt cap")
    if len(breaker_step) != 61:
        fail(f"Q4: expected 61 runs with a retry breaker step, got {len(breaker_step)}")
    if len(over_cap_excluded) != 121 or len(excluded_calls) != 147 or len(post_breaker_excluded) != 26:
        fail(
            "Q4: expected 121 over-cap + 26 post-breaker call rows excluded, "
            f"got {len(over_cap_excluded)} + {len(post_breaker_excluded)} = {len(excluded_calls)}"
        )
    if len(kept_apps) != len(nov_apps) or len(nov_apps) != 117:
        fail(f"Q4: expected all 117 Nov approvals retained at/before the stop step, got {len(kept_apps)}")
    if any(approval_step(a) != 4 for a in nov_apps):
        fail("Q4: this dataset expects every Nov approval to belong to step 4")
    if round_half_up(sum(float(c["tool_cost_usd"]) for c in post_breaker_excluded), 4) != 0.0778:
        fail("Q4: post-breaker excluded tool cost changed from the expected $0.0778")
    if round_half_up(sum(float(c["exec_latency_s"]) for c in post_breaker_excluded), 2) != 24.42:
        fail("Q4: post-breaker excluded latency changed from the expected 24.42 s")
    old_sim_cost = round_half_up(
        sum(float(r["orchestration_cost_usd"]) for r in nov_runs)
        + sum(float(c["tool_cost_usd"]) for c in nov_calls if int(c["attempt_no"]) <= 2),
        4,
    )
    old_sim_lat = round_half_up(
        sum(float(r["base_llm_latency_s"]) for r in nov_runs)
        + sum(float(c["exec_latency_s"]) for c in nov_calls if int(c["attempt_no"]) <= 2)
        + sum(
            min(120.0, float(a["wait_seconds"])) if a["shift"] == "night" else float(a["wait_seconds"])
            for a in nov_apps
        ),
        2,
    )
    if round_half_up(old_sim_cost - computed["simulated_total_cost_usd"], 4) != 0.0778 or round_half_up(
        old_sim_lat - computed["simulated_total_latency_s"], 2
    ) != 24.42:
        fail("Q4: post-breaker exclusion delta does not reconcile (expected $0.0778 / 24.42 s)")
    if computed["baseline_total_runs"] != 300:
        fail("Q4: expected 300 Nov runs")

    for key, expected in EXPECTED_Q4_HEADLINE.items():
        if key not in computed:
            fail(f"Q4: headline expectation references unknown field {key}")
        if isinstance(expected, int):
            if computed[key] != expected:
                fail(f"Q4: headline {key}={computed[key]} != expected {expected}")
        elif abs(computed[key] - expected) > 1e-9:
            fail(f"Q4: headline {key}={computed[key]} != expected {expected}")

    _emit(
        f"Q4 replay: success {base_success_runs}->{sim_success_runs} runs "
        f"({computed['baseline_success_rate_pct']}% -> {computed['simulated_success_rate_pct']}%); "
        f"cost ${computed['baseline_total_cost_usd']:.4f} -> ${computed['simulated_total_cost_usd']:.4f}; "
        f"cost/success ${computed['baseline_cost_per_success_usd']:.5f} -> ${computed['simulated_cost_per_success_usd']:.5f} "
        f"({computed['cost_per_success_change_pct']:+.2f}%); latency {computed['baseline_total_latency_s']} -> "
        f"{computed['simulated_total_latency_s']} s.",
        quiet,
    )
    _emit(
        f"Q4 evidence: {len(breaker_step)} runs hit a retry breaker (57 succeeded + 4 failed); "
        f"58 ok calls at attempt>=3 sit on 58 distinct runs (57 originally succeeded + run_0536 failed); "
        f"excluding 26 post-breaker calls (${sum(float(c['tool_cost_usd']) for c in post_breaker_excluded):.4f}, "
        f"{sum(float(c['exec_latency_s']) for c in post_breaker_excluded):.2f} s) moves the naive "
        f"attempt_no<=2 simulation from ${old_sim_cost:.4f}/{old_sim_lat:.2f} s to "
        f"${computed['simulated_total_cost_usd']:.4f}/{computed['simulated_total_latency_s']:.2f} s.",
        quiet,
    )
    return computed


def reconcile_q4(
    reference_rows: Any,
    runs: list[dict[str, str]],
    calls: list[dict[str, str]],
    approvals: list[dict[str, str]],
    quiet: bool = False,
) -> dict[str, Any]:
    computed = replay_q4(runs, calls, approvals, quiet=quiet)
    query_name = Q4_FILE
    if not isinstance(reference_rows, list) or len(reference_rows) != 1:
        count = len(reference_rows) if isinstance(reference_rows, list) else type(reference_rows).__name__
        fail(f"Q4: expected exactly 1 row, got {count}")
    row = reference_rows[0]
    if not isinstance(row, dict):
        fail(f"Q4[single row]: expected an object, got {type(row).__name__}")
    _check_row_fields(query_name, row, "single row")
    if set(row) != set(computed):
        fail(
            "Q4: reference field set differs from recomputed metrics: "
            f"missing={sorted(set(computed) - set(row))}, extra={sorted(set(row) - set(computed))}"
        )
    for field in QUERY_FIELDS[query_name]:
        compare_field(f"Q4[single row].{field}", field, computed[field], row[field])
    _emit(
        f"Q4 OK: single row; exact {len(QUERY_FIELDS[query_name])}-field set verified "
        "(no missing/extra fields).",
        quiet,
    )
    return computed


def reconcile_q5(
    reference_rows: Any,
    runs: list[dict[str, str]],
    calls_by_run: dict[str, list[dict[str, str]]],
    apps_by_run: dict[str, list[dict[str, str]]],
    quiet: bool = False,
) -> dict[str, Any]:
    query_name = Q5_FILE
    if not isinstance(reference_rows, list) or len(reference_rows) != 1:
        count = len(reference_rows) if isinstance(reference_rows, list) else type(reference_rows).__name__
        fail(f"Q5: expected exactly 1 row, got {count}")
    row = reference_rows[0]
    if not isinstance(row, dict):
        fail(f"Q5[single row]: expected an object, got {type(row).__name__}")
    _check_row_fields(query_name, row, "single row")

    run_by_id = {r["run_id"]: r for r in runs}
    if "run_0308" not in run_by_id:
        fail("Q5: expected run_0308 in agent_runs")
    r308 = run_by_id["run_0308"]
    c308 = calls_by_run.get("run_0308", [])
    a308 = apps_by_run.get("run_0308", [])
    computed: dict[str, Any] = {
        "run_id": r308["run_id"],
        "service": r308["service"],
        "shift": r308["shift"],
        "status": r308["status"],
        "call_rows": len(c308),
        "retry_rows": sum(1 for c in c308 if int(c["attempt_no"]) > 1),
        "approval_rows": len(a308),
        "true_orch_cost_usd": round_half_up(float(r308["orchestration_cost_usd"]), 4),
        "naive_orch_cost_usd": round_half_up(float(r308["orchestration_cost_usd"]) * len(c308), 4),
        "true_tool_cost_usd": round_half_up(sum(float(c["tool_cost_usd"]) for c in c308), 4),
        "retry_tool_cost_usd": round_half_up(
            sum(float(c["tool_cost_usd"]) for c in c308 if int(c["attempt_no"]) > 1), 4
        ),
        "true_total_cost_usd": round_half_up(
            float(r308["orchestration_cost_usd"]) + sum(float(c["tool_cost_usd"]) for c in c308), 4
        ),
        "true_e2e_latency_s": round_half_up(
            float(r308["base_llm_latency_s"])
            + sum(float(c["exec_latency_s"]) for c in c308)
            + sum(float(a["wait_seconds"]) for a in a308),
            2,
        ),
    }
    if set(computed) != set(QUERY_FIELDS[query_name]):
        fail(
            "Q5: internal field-set mismatch: "
            f"missing={sorted(set(QUERY_FIELDS[query_name]) - set(computed))}, "
            f"extra={sorted(set(computed) - set(QUERY_FIELDS[query_name]))}"
        )
    if set(row) != set(computed):
        fail(
            "Q5: reference field set differs from recomputed metrics: "
            f"missing={sorted(set(computed) - set(row))}, extra={sorted(set(row) - set(computed))}"
        )
    for field in QUERY_FIELDS[query_name]:
        compare_field(f"Q5[single row].{field}", field, computed[field], row[field])
    _emit(
        f"Q5 OK: single row ({computed['run_id']}); all {len(QUERY_FIELDS[query_name])} fields verified.",
        quiet,
    )
    return computed


def compute_and_check_increments(
    runs: list[dict[str, str]],
    calls: list[dict[str, str]],
    approvals: list[dict[str, str]],
    queries: dict[str, Any],
    quiet: bool = False,
) -> dict[str, float]:
    """Two-month direct increment attribution, independently computed and cross-checked."""
    stats: dict[str, dict[str, float]] = {}
    for month in ("2026-10", "2026-11"):
        month_runs = [r for r in runs if r["month"] == month]
        month_run_ids = {r["run_id"] for r in month_runs}
        month_calls = [c for c in calls if c["run_id"] in month_run_ids]
        month_apps = [a for a in approvals if a["run_id"] in month_run_ids]
        retry_calls = [c for c in month_calls if int(c["attempt_no"]) > 1]
        stats[month] = {
            "total_cost": sum(float(r["orchestration_cost_usd"]) for r in month_runs)
            + sum(float(c["tool_cost_usd"]) for c in month_calls),
            "tool_cost": sum(float(c["tool_cost_usd"]) for c in month_calls),
            "retry_spend": sum(float(c["tool_cost_usd"]) for c in retry_calls),
            "non_retry_tool_spend": sum(
                float(c["tool_cost_usd"]) for c in month_calls if int(c["attempt_no"]) <= 1
            ),
            "total_latency": sum(float(r["base_llm_latency_s"]) for r in month_runs)
            + sum(float(c["exec_latency_s"]) for c in month_calls)
            + sum(float(a["wait_seconds"]) for a in month_apps),
            "approval_wait": sum(float(a["wait_seconds"]) for a in month_apps),
        }

    oct_stats, nov_stats = stats["2026-10"], stats["2026-11"]
    total_cost_delta = nov_stats["total_cost"] - oct_stats["total_cost"]
    retry_spend_delta = nov_stats["retry_spend"] - oct_stats["retry_spend"]
    total_latency_delta = nov_stats["total_latency"] - oct_stats["total_latency"]
    approval_wait_delta = nov_stats["approval_wait"] - oct_stats["approval_wait"]

    computed: dict[str, float] = {
        "oct_total_cost_usd": round_half_up(oct_stats["total_cost"], 4),
        "nov_total_cost_usd": round_half_up(nov_stats["total_cost"], 4),
        "total_cost_delta_usd": round_half_up(total_cost_delta, 4),
        "oct_retry_spend_usd": round_half_up(oct_stats["retry_spend"], 4),
        "nov_retry_spend_usd": round_half_up(nov_stats["retry_spend"], 4),
        "retry_spend_delta_usd": round_half_up(retry_spend_delta, 4),
        "retry_spend_share_of_cost_delta_pct": round_half_up(
            100.0 * retry_spend_delta / total_cost_delta, 2
        ),
        "other_cost_delta_usd": round_half_up(total_cost_delta - retry_spend_delta, 4),
        "oct_total_latency_s": round_half_up(oct_stats["total_latency"], 2),
        "nov_total_latency_s": round_half_up(nov_stats["total_latency"], 2),
        "total_latency_delta_s": round_half_up(total_latency_delta, 2),
        "oct_approval_wait_s": round_half_up(oct_stats["approval_wait"], 2),
        "nov_approval_wait_s": round_half_up(nov_stats["approval_wait"], 2),
        "approval_wait_delta_s": round_half_up(approval_wait_delta, 2),
        "approval_wait_share_of_latency_delta_pct": round_half_up(
            100.0 * approval_wait_delta / total_latency_delta, 2
        ),
        "other_latency_delta_s": round_half_up(total_latency_delta - approval_wait_delta, 2),
    }
    if abs(computed["total_cost_delta_usd"] - computed["retry_spend_delta_usd"] - computed["other_cost_delta_usd"]) > 0.00011:
        fail("Increment: cost delta does not equal retry-spend delta + other-cost delta")
    if abs(
        computed["total_latency_delta_s"] - computed["approval_wait_delta_s"] - computed["other_latency_delta_s"]
    ) > 0.011:
        fail("Increment: latency delta does not equal approval-wait delta + other-latency delta")

    # Cross-check against the Q1/Q2/Q3/Q4 reference rows (which were validated above).
    q1_by_month = {row["month"]: row for row in queries[Q1_FILE]}
    q2_by_tool = {row["tool_name"]: row for row in queries[Q2_FILE]}
    q3_by_group = {(row["month"], row["shift_group"]): row for row in queries[Q3_FILE]}
    q4_row = queries[Q4_FILE][0]

    ref_cost_delta = round_half_up(
        q1_by_month["2026-11"]["true_total_cost_usd"] - q1_by_month["2026-10"]["true_total_cost_usd"], 4
    )
    if ref_cost_delta != computed["total_cost_delta_usd"]:
        fail(f"Increment: Q1 reference cost delta {ref_cost_delta} != computed {computed['total_cost_delta_usd']}")
    if round_half_up(q1_by_month["2026-10"]["true_total_cost_usd"], 4) != computed["oct_total_cost_usd"]:
        fail("Increment: Q1 reference 2026-10 total cost != computed total cost")
    if round_half_up(q1_by_month["2026-11"]["true_total_cost_usd"], 4) != computed["nov_total_cost_usd"]:
        fail("Increment: Q1 reference 2026-11 total cost != computed total cost")

    # Q1 tool spend = retry spend + non-retry tool spend for both months; the Nov retry-spend
    # total must also equal the sum of the Q2 reference groups.
    for month, month_stats in stats.items():
        q1_tool_cost = round_half_up(q1_by_month[month]["true_tool_cost_usd"], 4)
        recomputed_tool_cost = round_half_up(
            month_stats["retry_spend"] + month_stats["non_retry_tool_spend"], 4
        )
        if q1_tool_cost != recomputed_tool_cost:
            fail(
                f"Increment[{month}]: Q1 tool cost {q1_tool_cost} != retry-spend + non-retry tool spend "
                f"{recomputed_tool_cost}"
            )
    q2_nov_retry_ref = round_half_up(
        sum(float(row["retry_spend_cost_usd"]) for row in q2_by_tool.values()), 4
    )
    if q2_nov_retry_ref != computed["nov_retry_spend_usd"]:
        fail(
            f"Increment: Q2 reference sum of retry_spend_cost_usd {q2_nov_retry_ref} "
            f"!= computed {computed['nov_retry_spend_usd']}"
        )
    ref_retry_delta = round_half_up(q2_nov_retry_ref - computed["oct_retry_spend_usd"], 4)
    if ref_retry_delta != computed["retry_spend_delta_usd"]:
        fail(f"Increment: reference retry-spend delta {ref_retry_delta} != computed {computed['retry_spend_delta_usd']}")

    # Q3 total-wait values must agree with the increment attribution (ALL groups = approval wait).
    if round_half_up(q3_by_group[("2026-10", "ALL")]["total_wait_s"], 2) != computed["oct_approval_wait_s"]:
        fail("Increment: Q3 2026-10 ALL total_wait_s != computed approval wait")
    if round_half_up(q3_by_group[("2026-11", "ALL")]["total_wait_s"], 2) != computed["nov_approval_wait_s"]:
        fail("Increment: Q3 2026-11 ALL total_wait_s != computed approval wait")
    ref_wait_delta = round_half_up(
        q3_by_group[("2026-11", "ALL")]["total_wait_s"] - q3_by_group[("2026-10", "ALL")]["total_wait_s"], 2
    )
    if ref_wait_delta != computed["approval_wait_delta_s"]:
        fail(f"Increment: Q3 reference approval-wait delta {ref_wait_delta} != computed {computed['approval_wait_delta_s']}")
    if round_half_up(q4_row["baseline_total_latency_s"], 2) != computed["nov_total_latency_s"]:
        fail("Increment: Q4 baseline_total_latency_s != computed 2026-11 total latency")

    for key, expected in EXPECTED_INCREMENT.items():
        if key not in computed:
            fail(f"Increment: expected field {key} missing from computed values")
        if isinstance(expected, int):
            if computed[key] != expected:
                fail(f"Increment: {key}={computed[key]} != expected {expected}")
        elif abs(computed[key] - expected) > 1e-9:
            fail(f"Increment: {key}={computed[key]} != expected {expected}")

    _emit(
        f"Increment attribution: total cost +${computed['total_cost_delta_usd']:.4f} "
        f"(${computed['oct_total_cost_usd']:.4f} -> ${computed['nov_total_cost_usd']:.4f}); "
        f"retry spend +${computed['retry_spend_delta_usd']:.4f} "
        f"(${computed['oct_retry_spend_usd']:.4f} -> ${computed['nov_retry_spend_usd']:.4f}) = "
        f"{computed['retry_spend_share_of_cost_delta_pct']:.2f}% of cost growth; total latency "
        f"+{computed['total_latency_delta_s']:.2f} s ({computed['oct_total_latency_s']:.2f} -> "
        f"{computed['nov_total_latency_s']:.2f}); approval wait +{computed['approval_wait_delta_s']:.2f} s "
        f"({computed['oct_approval_wait_s']:.2f} -> {computed['nov_approval_wait_s']:.2f}) = "
        f"{computed['approval_wait_share_of_latency_delta_pct']:.2f}% of latency growth.",
        quiet,
    )
    return computed


def load_reference(reference_path: Path | str = REF_PATH) -> dict[str, Any]:
    path = Path(reference_path)
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        fail(f"reference: cannot read/parse {path}: {exc}")
    if not isinstance(raw, dict):
        fail(f"reference: top-level JSON must be an object, got {type(raw).__name__}")
    queries = raw.get("queries")
    if not isinstance(queries, dict):
        fail("reference: missing 'queries' object")
    missing_queries = [name for name in QUERY_FILES if name not in queries]
    extra_queries = [name for name in queries if name not in QUERY_FILES]
    if missing_queries or extra_queries:
        fail(f"reference: query-set mismatch: missing={missing_queries}, extra={extra_queries}")
    tables = raw.get("tables")
    if tables is not None and sorted(tables) != sorted(EXPECTED_TABLES):
        fail(f"reference: tables mismatch: expected {sorted(EXPECTED_TABLES)}, got {sorted(tables)}")
    return queries


def reconcile(reference_path: Path | str = REF_PATH, quiet: bool = False) -> dict[str, Any]:
    """Recompute everything from the raw CSVs and compare with the (injectable) reference JSON."""
    runs = load_csv("agent_runs.csv")
    calls = load_csv("tool_calls.csv")
    approvals = load_csv("approvals.csv")
    queries = load_reference(reference_path)

    # 0. Raw-data invariants + packaged SQLite mirror
    check_integrity(runs, calls, approvals, quiet=quiet)
    check_sqlite(runs, calls, approvals, quiet=quiet)

    run_by_id = {r["run_id"]: r for r in runs}
    calls_by_run: dict[str, list[dict[str, str]]] = defaultdict(list)
    for c in calls:
        calls_by_run[c["run_id"]].append(c)
    apps_by_run: dict[str, list[dict[str, str]]] = defaultdict(list)
    for a in approvals:
        apps_by_run[a["run_id"]].append(a)

    # 1. Q1: month groups, all fields, missing/extra/duplicate + month-ascending order.
    q1_expected = compute_expected_q1(runs, calls_by_run, apps_by_run)
    reconcile_grouped(Q1_FILE, q1_expected, queries[Q1_FILE], "month ascending", quiet=quiet)

    # 2. Q2: (risk_tier, tool_name) groups, all fields, retry-spend DESC / tool_name ASC order.
    q2_expected = compute_expected_q2(runs, calls)
    reconcile_grouped(
        Q2_FILE,
        q2_expected,
        queries[Q2_FILE],
        "retry_spend_cost_usd DESC, tool_name ASC",
        quiet=quiet,
    )

    # 3. Q3: (month, shift_group incl. ALL) groups, all fields, linear-interpolated quantiles.
    q3_expected = compute_expected_q3(runs, approvals)
    reconcile_grouped(
        Q3_FILE,
        q3_expected,
        queries[Q3_FILE],
        "month ASC, shift_group ALL/day/night",
        quiet=quiet,
    )
    check_q3_nov_night(q3_expected, runs, approvals, quiet=quiet)

    # 4. Q4: Nov policy replay, single row, exact field set.
    q4_computed = reconcile_q4(queries[Q4_FILE], runs, calls, approvals, quiet=quiet)

    # 5. Q5: single-run audit, single row, all fields.
    q5_computed = reconcile_q5(queries[Q5_FILE], runs, calls_by_run, apps_by_run, quiet=quiet)

    # 6. Two-month direct increment attribution, cross-checked against Q1/Q2/Q3/Q4 reference rows.
    increments = compute_and_check_increments(runs, calls, approvals, queries, quiet=quiet)

    _emit(
        "RECONCILIATION PASSED: 0 discrepancies across all 5 AVA DuckDB queries vs raw CSVs "
        "(all fields; Q1/Q2/Q3 group completeness, duplicates and ordering; Q4/Q5 exact field sets); "
        "Q3 quantiles linear-interpolated; increment attribution 83.39% / 60.26%; "
        "approval referential integrity, run/step timelines and CSV/SQLite parity verified.",
        quiet,
    )
    return {
        "q1": q1_expected,
        "q2": q2_expected,
        "q3": q3_expected,
        "q4": q4_computed,
        "q5": q5_computed,
        "increments": increments,
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Independently reconcile AVA agent-audit reference results against raw CSVs."
    )
    parser.add_argument(
        "--reference",
        default=str(REF_PATH),
        help="Path to reference_results.json (defaults to the case's checked-in results file).",
    )
    parser.add_argument("--quiet", action="store_true", help="Suppress success output; errors still raise.")
    args = parser.parse_args()
    reconcile(reference_path=args.reference, quiet=args.quiet)


if __name__ == "__main__":
    main()
