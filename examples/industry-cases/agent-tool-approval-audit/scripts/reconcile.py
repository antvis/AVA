"""Independent pure-Python (stdlib csv/json/sqlite3 only) reconciliation against AVA DuckDB results.

Besides recomputing the five queries from the raw CSVs (no SQL for the analysis math), this
script checks the approval/reference invariants that the AVA SQL relies on and that the
SQLite mirror is byte-for-value identical to the CSVs.
"""

from __future__ import annotations

import csv
import json
import sqlite3
from collections import Counter, defaultdict
from pathlib import Path

CASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = CASE_DIR / "data"
DB_PATH = DATA_DIR / "agent_audit.sqlite"
REF_PATH = CASE_DIR / "results" / "reference_results.json"

# Headline expectations for the fixed-SEED dataset under the reviewer-approved policy replay.
# They guard against silently changing the numbers that README/summary quote.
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


def assert_close(label: str, actual: float, expected: float, tol: float = 0.001) -> None:
    diff = abs(actual - expected)
    if diff > tol:
        raise AssertionError(f"MISMATCH [{label}]: python={actual} vs ava={expected} (diff={diff})")


def fail(message: str) -> None:
    raise AssertionError(message)


def check_integrity(
    runs: list[dict[str, str]],
    calls: list[dict[str, str]],
    approvals: list[dict[str, str]],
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
    print(
        f"Integrity OK: {len(runs)} runs / {len(calls)} calls / {len(approvals)} approvals; "
        f"{linked} non-empty approval call_ids all point to the first call of the same run+step; "
        f"{unlinked} unexecuted approvals (rejected={decisions['rejected']}, timed_out={decisions['timed_out']}) have empty call_id."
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
    print(f"SQLite mirror OK: agent_audit.sqlite exactly matches the 3 CSVs and passes reference checks.")


def replay_q4(
    runs: list[dict[str, str]],
    calls: list[dict[str, str]],
    approvals: list[dict[str, str]],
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

    computed: dict[str, float] = {
        "baseline_total_cost_usd": round(raw_base_cost, 4),
        "simulated_total_cost_usd": round(raw_sim_cost, 4),
        "cost_saved_usd": round(raw_base_cost - raw_sim_cost, 4),
        "cost_saved_pct": round(100.0 * (raw_base_cost - raw_sim_cost) / raw_base_cost, 2),
        "baseline_total_latency_s": round(raw_base_lat, 2),
        "simulated_total_latency_s": round(raw_sim_lat, 2),
        "latency_saved_s": round(raw_base_lat - raw_sim_lat, 2),
        "latency_saved_pct": round(100.0 * (raw_base_lat - raw_sim_lat) / raw_base_lat, 2),
        "baseline_total_runs": len(nov_runs),
        "baseline_success_runs": base_success_runs,
        "simulated_success_runs": sim_success_runs,
        "baseline_success_rate_pct": round(100.0 * base_success_runs / len(nov_runs), 2),
        "simulated_success_rate_pct": round(100.0 * sim_success_runs / len(nov_runs), 2),
        "baseline_cost_per_success_usd": round(raw_base_cost / base_success_runs, 5),
        "simulated_cost_per_success_usd": round(raw_sim_cost / sim_success_runs, 5),
        "cost_per_success_change_pct": round(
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
    if round(sum(float(c["tool_cost_usd"]) for c in post_breaker_excluded), 4) != 0.0778:
        fail("Q4: post-breaker excluded tool cost changed from the expected $0.0778")
    if round(sum(float(c["exec_latency_s"]) for c in post_breaker_excluded), 2) != 24.42:
        fail("Q4: post-breaker excluded latency changed from the expected 24.42 s")
    old_sim_cost = round(
        sum(float(r["orchestration_cost_usd"]) for r in nov_runs)
        + sum(float(c["tool_cost_usd"]) for c in nov_calls if int(c["attempt_no"]) <= 2),
        4,
    )
    old_sim_lat = round(
        sum(float(r["base_llm_latency_s"]) for r in nov_runs)
        + sum(float(c["exec_latency_s"]) for c in nov_calls if int(c["attempt_no"]) <= 2)
        + sum(
            min(120.0, float(a["wait_seconds"])) if a["shift"] == "night" else float(a["wait_seconds"])
            for a in nov_apps
        ),
        2,
    )
    if round(old_sim_cost - computed["simulated_total_cost_usd"], 4) != 0.0778 or round(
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

    print(
        f"Q4 replay: success {base_success_runs}->{sim_success_runs} runs "
        f"({computed['baseline_success_rate_pct']}% -> {computed['simulated_success_rate_pct']}%); "
        f"cost ${computed['baseline_total_cost_usd']:.4f} -> ${computed['simulated_total_cost_usd']:.4f}; "
        f"cost/success ${computed['baseline_cost_per_success_usd']:.5f} -> ${computed['simulated_cost_per_success_usd']:.5f} "
        f"({computed['cost_per_success_change_pct']:+.2f}%); latency {computed['baseline_total_latency_s']} -> "
        f"{computed['simulated_total_latency_s']} s."
    )
    print(
        f"Q4 evidence: {len(breaker_step)} runs hit a retry breaker (57 succeeded + 4 failed); "
        f"58 ok calls at attempt>=3 sit on 58 distinct runs (57 originally succeeded + run_0536 failed); "
        f"excluding 26 post-breaker calls (${sum(float(c['tool_cost_usd']) for c in post_breaker_excluded):.4f}, "
        f"{sum(float(c['exec_latency_s']) for c in post_breaker_excluded):.2f} s) moves the naive "
        f"attempt_no<=2 simulation from ${old_sim_cost:.4f}/{old_sim_lat:.2f} s to "
        f"${computed['simulated_total_cost_usd']:.4f}/{computed['simulated_total_latency_s']:.2f} s."
    )
    return computed


def main() -> None:
    runs = load_csv("agent_runs.csv")
    calls = load_csv("tool_calls.csv")
    approvals = load_csv("approvals.csv")
    ref = json.loads(REF_PATH.read_text(encoding="utf-8"))["queries"]

    # 0. Raw-data invariants + packaged SQLite mirror
    check_integrity(runs, calls, approvals)
    check_sqlite(runs, calls, approvals)

    run_by_id = {r["run_id"]: r for r in runs}
    calls_by_run: dict[str, list[dict[str, str]]] = defaultdict(list)
    for c in calls:
        calls_by_run[c["run_id"]].append(c)
    apps_by_run: dict[str, list[dict[str, str]]] = defaultdict(list)
    for a in approvals:
        apps_by_run[a["run_id"]].append(a)

    # 1. Reconcile Q1: naive vs true grain cost & latency per month
    for row in ref["01_naive_vs_correct_cost.sql"]:
        m = row["month"]
        m_runs = [r for r in runs if r["month"] == m]
        naive_rows = sum(max(1, len(calls_by_run[r["run_id"]])) for r in m_runs)
        naive_orch = round(
            sum(float(r["orchestration_cost_usd"]) * max(1, len(calls_by_run[r["run_id"]])) for r in m_runs), 4
        )
        true_orch = round(sum(float(r["orchestration_cost_usd"]) for r in m_runs), 4)
        true_tool = round(sum(float(c["tool_cost_usd"]) for r in m_runs for c in calls_by_run[r["run_id"]]), 4)
        true_total = round(true_orch + true_tool, 4)
        success_pct = round(100.0 * sum(1 for r in m_runs if r["status"] == "succeeded") / len(m_runs), 2)
        e2e_lat = sum(
            float(r["base_llm_latency_s"])
            + sum(float(c["exec_latency_s"]) for c in calls_by_run[r["run_id"]])
            + sum(float(a["wait_seconds"]) for a in apps_by_run[r["run_id"]])
            for r in m_runs
        ) / len(m_runs)

        assert_close(f"Q1[{m}].total_runs", len(m_runs), row["total_runs"], 0)
        assert_close(f"Q1[{m}].naive_joined_rows", naive_rows, row["naive_joined_rows"], 0)
        assert_close(f"Q1[{m}].success_rate_pct", success_pct, row["success_rate_pct"], 0.01)
        assert_close(f"Q1[{m}].naive_orch_cost_usd", naive_orch, row["naive_orch_cost_usd"])
        assert_close(f"Q1[{m}].true_orch_cost_usd", true_orch, row["true_orch_cost_usd"])
        assert_close(f"Q1[{m}].orch_inflation_factor", round(naive_orch / true_orch, 2), row["orch_inflation_factor"], 0.01)
        assert_close(f"Q1[{m}].true_tool_cost_usd", true_tool, row["true_tool_cost_usd"])
        assert_close(f"Q1[{m}].true_total_cost_usd", true_total, row["true_total_cost_usd"])
        assert_close(f"Q1[{m}].avg_cost_per_run_usd", round(true_total / len(m_runs), 4), row["avg_cost_per_run_usd"], 0.0001)
        assert_close(f"Q1[{m}].avg_e2e_latency_s", round(e2e_lat, 2), row["avg_e2e_latency_s"], 0.01)

    # 2. Reconcile Q2: Nov tool retry waste
    nov_calls = [c for c in calls if run_by_id[c["run_id"]]["month"] == "2026-11"]
    total_retry_cost = sum(float(c["tool_cost_usd"]) for c in nov_calls if int(c["attempt_no"]) > 1)
    for row in ref["02_tool_retry_cost_breakdown.sql"]:
        t_calls = [c for c in nov_calls if c["tool_name"] == row["tool_name"]]
        r_calls = [c for c in t_calls if int(c["attempt_no"]) > 1]
        w_cost = round(sum(float(c["tool_cost_usd"]) for c in r_calls), 4)
        w_lat = round(sum(float(c["exec_latency_s"]) for c in r_calls), 2)
        assert_close(f"Q2[{row['tool_name']}].total_calls", len(t_calls), row["total_calls"], 0)
        assert_close(f"Q2[{row['tool_name']}].retry_calls", len(r_calls), row["retry_calls"], 0)
        assert_close(f"Q2[{row['tool_name']}].wasted_retry_cost_usd", w_cost, row["wasted_retry_cost_usd"])
        assert_close(f"Q2[{row['tool_name']}].wasted_retry_latency_s", w_lat, row["wasted_retry_latency_s"], 0.01)
        assert_close(
            f"Q2[{row['tool_name']}].share_pct",
            round(100.0 * w_cost / total_retry_cost, 2),
            row["share_of_retry_cost_pct"],
            0.02,
        )

    # 3. Reconcile Q3: Shift approvals
    for row in ref["03_shift_approval_tail_latency.sql"]:
        m, sg = row["month"], row["shift_group"]
        sub = [a for a in approvals if run_by_id[a["run_id"]]["month"] == m and (sg == "ALL" or a["shift"] == sg)]
        tot_wait = round(sum(float(a["wait_seconds"]) for a in sub), 2)
        assert_close(f"Q3[{m}/{sg}].count", len(sub), row["approval_count"], 0)
        assert_close(f"Q3[{m}/{sg}].total_wait_s", tot_wait, row["total_wait_s"], 0.01)

    # 4. Reconcile Q4: Nov policy replay (2-attempt cap, stop on failure, 120 s night-wait cap)
    q4 = ref["04_retry_cap_and_shift_policy_impact.sql"][0]
    computed_q4 = replay_q4(runs, calls, approvals)
    for key, value in computed_q4.items():
        if key not in q4:
            fail(f"Q4 reference JSON is missing field {key}")
        if isinstance(value, int):
            assert_close(f"Q4.{key}", value, q4[key], 0)
        elif key.endswith("_pct") or key.endswith("_latency_s"):
            assert_close(f"Q4.{key}", value, q4[key], 0.011)
        elif key.endswith("_per_success_usd"):
            assert_close(f"Q4.{key}", value, q4[key], 0.00001)
        else:
            assert_close(f"Q4.{key}", value, q4[key], 0.0001)

    # 5. Reconcile Q5: Single-run audit (run_0308)
    q5 = ref["05_single_run_audit.sql"][0]
    r308 = run_by_id["run_0308"]
    c308 = calls_by_run["run_0308"]
    a308 = apps_by_run["run_0308"]
    assert_close("Q5.call_rows", len(c308), q5["call_rows"], 0)
    assert_close("Q5.retry_rows", sum(1 for c in c308 if int(c["attempt_no"]) > 1), q5["retry_rows"], 0)
    assert_close("Q5.approval_rows", len(a308), q5["approval_rows"], 0)
    assert_close("Q5.true_orch_cost", float(r308["orchestration_cost_usd"]), q5["true_orch_cost_usd"])
    assert_close("Q5.naive_orch_cost", round(float(r308["orchestration_cost_usd"]) * len(c308), 4), q5["naive_orch_cost_usd"])
    assert_close("Q5.true_tool_cost", round(sum(float(c["tool_cost_usd"]) for c in c308), 4), q5["true_tool_cost_usd"])
    assert_close(
        "Q5.retry_tool_cost",
        round(sum(float(c["tool_cost_usd"]) for c in c308 if int(c["attempt_no"]) > 1), 4),
        q5["retry_tool_cost_usd"],
    )
    assert_close(
        "Q5.true_total_cost",
        round(float(r308["orchestration_cost_usd"]) + sum(float(c["tool_cost_usd"]) for c in c308), 4),
        q5["true_total_cost_usd"],
    )
    assert_close(
        "Q5.true_e2e_latency_s",
        round(
            float(r308["base_llm_latency_s"])
            + sum(float(c["exec_latency_s"]) for c in c308)
            + sum(float(a["wait_seconds"]) for a in a308),
            2,
        ),
        q5["true_e2e_latency_s"],
        0.01,
    )

    print(
        "RECONCILIATION PASSED: 0 discrepancies across all 5 AVA DuckDB queries vs raw CSVs; "
        "approval referential integrity, run/step timelines and CSV/SQLite parity verified."
    )


if __name__ == "__main__":
    main()
