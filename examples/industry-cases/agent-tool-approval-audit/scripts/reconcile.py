"""Independent pure-Python (stdlib csv/json only) reconciliation against AVA DuckDB results."""

from __future__ import annotations

import csv
import json
from collections import defaultdict
from pathlib import Path

CASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = CASE_DIR / "data"
REF_PATH = CASE_DIR / "results" / "reference_results.json"


def load_csv(name: str) -> list[dict[str, str]]:
    with (DATA_DIR / name).open("r", encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def assert_close(label: str, actual: float, expected: float, tol: float = 0.001) -> None:
    diff = abs(actual - expected)
    if diff > tol:
        raise AssertionError(f"MISMATCH [{label}]: python={actual} vs ava={expected} (diff={diff})")


def main() -> None:
    runs = load_csv("agent_runs.csv")
    calls = load_csv("tool_calls.csv")
    approvals = load_csv("approvals.csv")
    ref = json.loads(REF_PATH.read_text(encoding="utf-8"))["queries"]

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
        e2e_lat = sum(
            float(r["base_llm_latency_s"])
            + sum(float(c["exec_latency_s"]) for c in calls_by_run[r["run_id"]])
            + sum(float(a["wait_seconds"]) for a in apps_by_run[r["run_id"]])
            for r in m_runs
        ) / len(m_runs)

        assert_close(f"Q1[{m}].total_runs", len(m_runs), row["total_runs"], 0)
        assert_close(f"Q1[{m}].naive_joined_rows", naive_rows, row["naive_joined_rows"], 0)
        assert_close(f"Q1[{m}].naive_orch_cost_usd", naive_orch, row["naive_orch_cost_usd"])
        assert_close(f"Q1[{m}].true_orch_cost_usd", true_orch, row["true_orch_cost_usd"])
        assert_close(f"Q1[{m}].true_tool_cost_usd", true_tool, row["true_tool_cost_usd"])
        assert_close(f"Q1[{m}].true_total_cost_usd", true_total, row["true_total_cost_usd"])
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

    # 4. Reconcile Q4: Nov policy simulation
    q4 = ref["04_retry_cap_and_shift_policy_impact.sql"][0]
    nov_runs = [r for r in runs if r["month"] == "2026-11"]
    nov_apps = [a for a in approvals if run_by_id[a["run_id"]]["month"] == "2026-11"]
    base_cost = round(
        sum(float(r["orchestration_cost_usd"]) for r in nov_runs) + sum(float(c["tool_cost_usd"]) for c in nov_calls), 4
    )
    sim_cost = round(
        sum(float(r["orchestration_cost_usd"]) for r in nov_runs)
        + sum(float(c["tool_cost_usd"]) for c in nov_calls if int(c["attempt_no"]) <= 2),
        4,
    )
    base_lat = round(
        sum(float(r["base_llm_latency_s"]) for r in nov_runs)
        + sum(float(c["exec_latency_s"]) for c in nov_calls)
        + sum(float(a["wait_seconds"]) for a in nov_apps),
        2,
    )
    sim_lat = round(
        sum(float(r["base_llm_latency_s"]) for r in nov_runs)
        + sum(float(c["exec_latency_s"]) for c in nov_calls if int(c["attempt_no"]) <= 2)
        + sum(min(120.0, float(a["wait_seconds"])) if a["shift"] == "night" else float(a["wait_seconds"]) for a in nov_apps),
        2,
    )
    assert_close("Q4.baseline_total_cost_usd", base_cost, q4["baseline_total_cost_usd"])
    assert_close("Q4.simulated_total_cost_usd", sim_cost, q4["simulated_total_cost_usd"])
    assert_close("Q4.baseline_total_latency_s", base_lat, q4["baseline_total_latency_s"], 0.01)
    assert_close("Q4.simulated_total_latency_s", sim_lat, q4["simulated_total_latency_s"], 0.01)

    # 5. Reconcile Q5: Single-run audit (run_0308)
    q5 = ref["05_single_run_audit.sql"][0]
    r308 = run_by_id["run_0308"]
    c308 = calls_by_run["run_0308"]
    a308 = apps_by_run["run_0308"]
    assert_close("Q5.call_rows", len(c308), q5["call_rows"], 0)
    assert_close("Q5.true_orch_cost", float(r308["orchestration_cost_usd"]), q5["true_orch_cost_usd"])
    assert_close("Q5.naive_orch_cost", round(float(r308["orchestration_cost_usd"]) * len(c308), 4), q5["naive_orch_cost_usd"])
    assert_close("Q5.true_tool_cost", round(sum(float(c["tool_cost_usd"]) for c in c308), 4), q5["true_tool_cost_usd"])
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

    print("RECONCILIATION PASSED: 0 discrepancies across all 5 AVA DuckDB queries vs raw CSVs.")


if __name__ == "__main__":
    main()
