#!/usr/bin/env bash
# End-to-end reproducible AVA CLI runner for the LLM Serving SLO & Cost Audit case pack.
# Requires Node.js >= 22.13 and a built AVA CLI (`npm run build:cjs` in repo root).
# No LLM API key is required.
set -euo pipefail

CASE_DIR="$(cd "$(dirname "$0")/.." && pwd)"
REPO_ROOT="$(cd "$CASE_DIR/../../.." && pwd)"
AVA_BIN="${AVA_BIN:-node $REPO_ROOT/lib/cli/index.js}"

echo "[1/5] Generating deterministic telemetry dataset..."
python3 "$CASE_DIR/scripts/generate_data.py"

echo "[2/5] Loading multi-table SQLite source into AVA (DuckDB engine)..."
SOURCE_JSON=$($AVA_BIN source "$CASE_DIR/data/llm_serving_telemetry.sqlite")
DATASET_ID=$(node -e "const d = JSON.parse(process.argv[1]); console.log(d.datasetId);" "$SOURCE_JSON")
echo "      datasetId = $DATASET_ID"

cleanup() {
  echo "[Cleanup] Disposing AVA session $DATASET_ID..."
  $AVA_BIN dispose "$DATASET_ID" >/dev/null 2>&1 || true
}
trap cleanup EXIT

mkdir -p "$CASE_DIR/results"

echo "[3/5] Exporting schema and running all 4 AVA SQL queries..."
$AVA_BIN schema "$DATASET_ID" > "$CASE_DIR/results/ava_schema.json"
$AVA_BIN query "$DATASET_ID" --dsl "@$CASE_DIR/queries/q1_overall_ttft_paradox.sql" > "$CASE_DIR/results/ava_q1.json"
$AVA_BIN query "$DATASET_ID" --dsl "@$CASE_DIR/queries/q2_cohort_drilldown.sql" > "$CASE_DIR/results/ava_q2.json"
$AVA_BIN query "$DATASET_ID" --dsl "@$CASE_DIR/queries/q3_join_trap_vs_exact_cost.sql" > "$CASE_DIR/results/ava_q3.json"
$AVA_BIN query "$DATASET_ID" --dsl "@$CASE_DIR/queries/q4_concrete_request_audit.sql" > "$CASE_DIR/results/ava_q4.json"

echo "[4/5] Running independent Python CSV cross-check..."
python3 "$CASE_DIR/scripts/verify_answers.py"

echo "[5/5] All AVA CLI queries and independent CSV reconciliations passed!"
