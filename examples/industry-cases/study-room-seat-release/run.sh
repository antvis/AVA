#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
ava() {
  if [[ -n "${AVA_BIN:-}" ]]; then
    "$AVA_BIN" "$@"
  else
    npx --yes @antv/ava@4.0.9 "$@"
  fi
}
mkdir -p results
python3 prepare.py
python3 simulate.py
dataset_id=$(ava source ./study_room.sqlite |
  node -e 'const {datasetId} = JSON.parse(require("node:fs").readFileSync(0,"utf8")); if (!datasetId) process.exit(1); console.log(datasetId)')
trap 'ava dispose "$dataset_id" >/dev/null' EXIT
for query in occupancy release strategies trace; do
  ava query "$dataset_id" --dsl "@$query.sql" > "results/$query.json"
done
python3 verify.py
python3 check_replay.py
