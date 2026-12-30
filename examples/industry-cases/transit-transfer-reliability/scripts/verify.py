#!/usr/bin/env python3
import csv
import json
import sqlite3
import sys
from datetime import datetime
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
CASE_DIR = SCRIPT_DIR.parent
DATA_DIR = CASE_DIR / "data"
RESULTS_DIR = CASE_DIR / "results"
sys.dont_write_bytecode = True
sys.path.insert(0, str(SCRIPT_DIR))

import generate_data  # noqa: E402

ON_TIME_THRESHOLD_MIN = 5
TIME_FORMAT = "%Y-%m-%d %H:%M:%S"

TOL_INT = 0
TOL_RATE = 1e-4
TOL_MIN_3 = 6e-4
TOL_MIN_2 = 6e-3


class CheckFailure(Exception):
    pass


def require(condition, message):
    if not condition:
        raise CheckFailure(message)


def load_csv(path):
    with path.open(encoding="utf-8", newline="") as handle:
        return list(csv.DictReader(handle))


def parse_time(value):
    return datetime.strptime(value, TIME_FORMAT)


def minutes_between(start, end):
    return (parse_time(end) - parse_time(start)).total_seconds() / 60.0


def assert_close(actual, expected, tolerance, label):
    require(
        abs(float(actual) - float(expected)) <= tolerance,
        f"{label}: actual={actual} expected={expected} tolerance={tolerance}",
    )


def assert_equal(actual, expected, label):
    require(actual == expected, f"{label}: actual={actual!r} expected={expected!r}")


def quantile_cont(values, percentile):
    ordered = sorted(values)
    if not ordered:
        raise ValueError("empty quantile input")
    position = (len(ordered) - 1) * percentile
    low = int(position)
    high = min(low + 1, len(ordered) - 1)
    fraction = position - low
    return ordered[low] + (ordered[high] - ordered[low]) * fraction


def compute_transfer_metrics(transfers, arrivals_by_id):
    metrics = []
    for row in transfers:
        arrival = arrivals_by_id[row["feeder_arrival_id"]]
        planned_wait = minutes_between(
            arrival["planned_arrival"], row["planned_connecting_departure"]
        )
        actual_wait = minutes_between(
            arrival["actual_arrival"], row["connecting_actual_departure"]
        )
        extra_wait = actual_wait - planned_wait
        missed = row["boarded_connecting_trip_id"] != row["planned_connecting_trip_id"]
        metrics.append(
            {
                "row": row,
                "arrival": arrival,
                "delay_min": int(arrival["delay_min"]),
                "planned_wait": planned_wait,
                "actual_wait": actual_wait,
                "extra_wait": extra_wait,
                "missed": missed,
            }
        )
    return metrics


def summary_row(items):
    count = len(items)
    missed_count = sum(1 for item in items if item["missed"])
    return {
        "attempts": count,
        "missed_attempts": missed_count,
        "missed_rate": missed_count / count,
        "avg_planned_wait_min": sum(item["planned_wait"] for item in items) / count,
        "avg_actual_wait_min": sum(item["actual_wait"] for item in items) / count,
        "avg_extra_wait_min": sum(item["extra_wait"] for item in items) / count,
        "p95_extra_wait_min": quantile_cont([item["extra_wait"] for item in items], 0.95),
    }


def check_reference(q1_expected, q2_expected, q3_expected, q4_expected, q5_expected, metrics, arrivals):
    observations = len(arrivals)
    on_time = [row for row in arrivals if int(row["delay_min"]) <= ON_TIME_THRESHOLD_MIN]
    expected_q1 = {
        "observations": observations,
        "on_time_observations": len(on_time),
        "on_time_rate": len(on_time) / observations,
        "avg_delay_min": sum(int(row["delay_min"]) for row in arrivals) / observations,
        "max_delay_min": max(int(row["delay_min"]) for row in arrivals),
    }
    assert_equal(len(q1_expected), 1, "q1 row count")
    for key, value in expected_q1.items():
        actual = q1_expected[0][key]
        if key in {"avg_delay_min"}:
            assert_close(actual, value, TOL_MIN_2, f"q1.{key}")
        elif key == "on_time_rate":
            assert_close(actual, value, TOL_RATE, f"q1.{key}")
        else:
            assert_equal(actual, value, f"q1.{key}")
    print(f"PASS q1 overall: observations={observations}, on_time_rate={expected_q1['on_time_rate']:.4f}")

    cells = {}
    for row in arrivals:
        key = (row["line_id"], row["period"])
        bucket = cells.setdefault(key, {"line_name": row["line_name"], "rows": []})
        bucket["rows"].append(row)
    assert_equal(len(q2_expected), len(cells), "q2 row count")
    for expected in q2_expected:
        key = (expected["line_id"], expected["period"])
        require(key in cells, f"q2 unknown cell {key}")
        cell = cells[key]
        rows = cell["rows"]
        on_time_cell = sum(1 for row in rows if int(row["delay_min"]) <= ON_TIME_THRESHOLD_MIN)
        assert_equal(expected["line_name"], cell["line_name"], f"q2 {key}.line_name")
        assert_equal(expected["observations"], len(rows), f"q2 {key}.observations")
        assert_equal(expected["on_time_observations"], on_time_cell, f"q2 {key}.on_time")
        assert_close(expected["on_time_rate"], on_time_cell / len(rows), TOL_RATE, f"q2 {key}.rate")
        assert_close(
            expected["avg_delay_min"],
            sum(int(row["delay_min"]) for row in rows) / len(rows),
            TOL_MIN_2,
            f"q2 {key}.avg_delay",
        )
        assert_equal(
            expected["max_delay_min"],
            max(int(row["delay_min"]) for row in rows),
            f"q2 {key}.max_delay",
        )
    assert_equal(sum(row["observations"] for row in q2_expected), observations, "q2 observations sum")
    assert_equal(
        sum(row["on_time_observations"] for row in q2_expected),
        len(on_time),
        "q2 on-time observations sum",
    )
    print(f"PASS q2 line x period: {len(cells)} cells reconciled with overall totals")

    groups = {
        "all": metrics,
        "caught_planned_connection": [item for item in metrics if not item["missed"]],
        "missed_planned_connection": [item for item in metrics if item["missed"]],
    }
    expected_q3 = {name: summary_row(items) for name, items in groups.items()}
    assert_equal(len(q3_expected), len(expected_q3), "q3 row count")
    observed_categories = set()
    for row in q3_expected:
        category = row["category"]
        observed_categories.add(category)
        require(category in expected_q3, f"q3 unknown category {category}")
        expected = expected_q3[category]
        assert_equal(row["attempts"], expected["attempts"], f"q3 {category}.attempts")
        assert_equal(row["missed_attempts"], expected["missed_attempts"], f"q3 {category}.missed_attempts")
        assert_close(row["missed_rate"], expected["missed_rate"], TOL_RATE, f"q3 {category}.missed_rate")
        for field in ["avg_planned_wait_min", "avg_actual_wait_min", "avg_extra_wait_min", "p95_extra_wait_min"]:
            assert_close(row[field], expected[field], TOL_MIN_3, f"q3 {category}.{field}")
    assert_equal(observed_categories, set(expected_q3), "q3 category set")
    print(f"PASS q3 transfer waits: {len(metrics)} attempts reconciled")

    buckets = {}
    for item in metrics:
        delay = item["delay_min"]
        if delay <= 5:
            bucket = "01_delay_le_5"
        elif delay <= 10:
            bucket = "02_delay_6_10"
        elif delay <= 15:
            bucket = "03_delay_11_15"
        else:
            bucket = "04_delay_gt_15"
        buckets.setdefault(bucket, []).append(item)
    assert_equal(len(q4_expected), len(buckets), "q4 row count")
    for row in q4_expected:
        bucket = row["delay_bucket"]
        require(bucket in buckets, f"q4 unknown bucket {bucket}")
        items = buckets[bucket]
        missed_count = sum(1 for item in items if item["missed"])
        assert_equal(row["attempts"], len(items), f"q4 {bucket}.attempts")
        assert_equal(row["missed_attempts"], missed_count, f"q4 {bucket}.missed_attempts")
        assert_close(row["missed_rate"], missed_count / len(items), TOL_RATE, f"q4 {bucket}.missed_rate")
        assert_close(
            row["avg_extra_wait_min"],
            sum(item["extra_wait"] for item in items) / len(items),
            TOL_MIN_3,
            f"q4 {bucket}.avg_extra_wait",
        )
        assert_close(
            row["avg_total_transfer_penalty_min"],
            sum(item["delay_min"] + item["extra_wait"] for item in items) / len(items),
            TOL_MIN_3,
            f"q4 {bucket}.avg_total_penalty",
        )
    assert_equal(sum(row["attempts"] for row in q4_expected), len(metrics), "q4 attempts sum")
    assert_equal(
        sum(row["missed_attempts"] for row in q4_expected),
        sum(1 for item in metrics if item["missed"]),
        "q4 missed sum",
    )
    print(f"PASS q4 late buckets: {len(buckets)} delay buckets reconciled")

    missed_items = [item for item in metrics if item["missed"]]
    ranked = sorted(missed_items, key=lambda item: (-item["extra_wait"], item["row"]["transfer_id"]))[:20]
    assert_equal(len(q5_expected), len(ranked), "q5 row count")
    for expected, item in zip(q5_expected, ranked):
        row = item["row"]
        arrival = item["arrival"]
        assert_equal(expected["transfer_id"], row["transfer_id"], "q5 transfer_id")
        assert_equal(expected["transfer_date"], row["transfer_date"], "q5 transfer_date")
        assert_equal(expected["period"], row["period"], "q5 period")
        assert_equal(expected["feeder_line_id"], row["feeder_line_id"], "q5 feeder_line_id")
        assert_equal(expected["connecting_line_id"], row["connecting_line_id"], "q5 connecting_line_id")
        assert_equal(expected["planned_feeder_arrival"], arrival["planned_arrival"], "q5 planned_feeder_arrival")
        assert_equal(expected["actual_feeder_arrival"], arrival["actual_arrival"], "q5 actual_feeder_arrival")
        assert_equal(expected["feeder_delay_min"], int(arrival["delay_min"]), "q5 feeder_delay_min")
        assert_equal(
            expected["planned_connecting_departure"],
            row["planned_connecting_departure"],
            "q5 planned_connecting_departure",
        )
        assert_equal(
            expected["boarded_connecting_actual_departure"],
            row["connecting_actual_departure"],
            "q5 boarded_actual_departure",
        )
        assert_equal(
            expected["boarded_connecting_trip_id"],
            row["boarded_connecting_trip_id"],
            "q5 boarded_connecting_trip_id",
        )
        assert_close(expected["planned_wait_min"], item["planned_wait"], TOL_MIN_3, "q5 planned_wait_min")
        assert_close(expected["actual_wait_min"], item["actual_wait"], TOL_MIN_3, "q5 actual_wait_min")
        assert_close(expected["extra_wait_min"], item["extra_wait"], TOL_MIN_3, "q5 extra_wait_min")
    print(f"PASS q5 missed records: top {len(ranked)} reconciled; total missed={len(missed_items)}")


def check_csv_sqlite(arrivals, transfers):
    connection = sqlite3.connect(DATA_DIR / "transit_reliability.sqlite")
    try:
        arrival_rows = connection.execute(
            "SELECT arrival_id, line_id, line_name, service_date, period, trip_id, planned_arrival, actual_arrival, delay_min "
            "FROM arrivals ORDER BY arrival_id"
        ).fetchall()
        transfer_rows = connection.execute(
            "SELECT transfer_id, transfer_date, period, feeder_arrival_id, feeder_line_id, connecting_line_id, "
            "planned_connecting_trip_id, planned_connecting_departure, boarded_connecting_trip_id, connecting_actual_departure "
            "FROM transfers ORDER BY transfer_id"
        ).fetchall()
    finally:
        connection.close()

    expected_arrivals = [
        (
            row["arrival_id"],
            row["line_id"],
            row["line_name"],
            row["service_date"],
            row["period"],
            row["trip_id"],
            row["planned_arrival"],
            row["actual_arrival"],
            int(row["delay_min"]),
        )
        for row in arrivals
    ]
    expected_transfers = [
        (
            row["transfer_id"],
            row["transfer_date"],
            row["period"],
            row["feeder_arrival_id"],
            row["feeder_line_id"],
            row["connecting_line_id"],
            row["planned_connecting_trip_id"],
            row["planned_connecting_departure"],
            row["boarded_connecting_trip_id"],
            row["connecting_actual_departure"],
        )
        for row in transfers
    ]
    assert_equal(arrival_rows, expected_arrivals, "sqlite arrivals mirror")
    assert_equal(transfer_rows, expected_transfers, "sqlite transfers mirror")
    print(f"PASS mirror: sqlite matches CSV for {len(arrival_rows)} arrivals and {len(transfer_rows)} transfers")


def check_deterministic_regeneration(arrivals, transfers):
    regenerated_arrivals, regenerated_transfers = generate_data.generate()
    normalized_arrivals = [
        {
            **row,
            "planned_arrival": generate_data.fmt(row["planned_arrival"]),
            "actual_arrival": generate_data.fmt(row["actual_arrival"]),
        }
        for row in regenerated_arrivals
    ]
    normalized_transfers = [
        {
            **row,
            "planned_connecting_departure": generate_data.fmt(row["planned_connecting_departure"]),
            "connecting_actual_departure": generate_data.fmt(row["connecting_actual_departure"]),
        }
        for row in regenerated_transfers
    ]
    set_arrival_fields = {key: str(value) for key, value in normalized_arrivals[0].items()}
    require(set_arrival_fields.keys() == arrivals[0].keys(), "regenerated arrival columns differ")
    require(
        [{key: str(value) for key, value in row.items()} for row in normalized_arrivals] == arrivals,
        "regenerated arrivals differ from data/arrivals.csv",
    )
    require(
        [{key: str(value) for key, value in row.items()} for row in normalized_transfers] == transfers,
        "regenerated transfers differ from data/transfers.csv",
    )
    print(
        f"PASS determinism: seed {generate_data.SEED} regenerates identical "
        f"{len(arrivals)} arrivals and {len(transfers)} transfers"
    )


def main():
    arrivals = load_csv(DATA_DIR / "arrivals.csv")
    transfers = load_csv(DATA_DIR / "transfers.csv")
    arrivals_by_id = {row["arrival_id"]: row for row in arrivals}
    require(len(arrivals_by_id) == len(arrivals), "duplicate arrival_id in CSV")
    require(len({row["transfer_id"] for row in transfers}) == len(transfers), "duplicate transfer_id in CSV")

    reference = json.loads((RESULTS_DIR / "reference_results.json").read_text(encoding="utf-8"))
    queries = reference["queries"]
    metrics = compute_transfer_metrics(transfers, arrivals_by_id)

    check_csv_sqlite(arrivals, transfers)
    check_deterministic_regeneration(arrivals, transfers)
    check_reference(
        queries["01_overall_on_time.sql"],
        queries["02_line_period_on_time.sql"],
        queries["03_transfer_wait_summary.sql"],
        queries["04_late_arrivals_missed_rate.sql"],
        queries["05_missed_connection_records.sql"],
        metrics,
        arrivals,
    )
    print("ALL CHECKS PASSED")


if __name__ == "__main__":
    try:
        main()
    except CheckFailure as error:
        print(f"CHECK FAILED: {error}", file=sys.stderr)
        sys.exit(1)
