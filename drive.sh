#!/usr/bin/env bash
#
# Drives the repro Worker: hits each handler mode N times with a unique run id.
# Every request emits two tagged console.log lines:
#
#   REPRO run=<RUN> mode=<MODE> req=<N> seq=<1|2>
#
# so delivery can be counted unambiguously downstream (see analyze.mjs).
#
# Usage:
#   ./drive.sh [BASE_URL] [RUN_ID] [REQUESTS_PER_MODE] [CONCURRENCY]
#
# Or via env vars (override positional):
#   BASE_URL, RUN_ID, REQUESTS_PER_MODE, CONCURRENCY, MODES
#
# Examples:
#   ./drive.sh                                   # defaults: 10 req/mode, sequential
#   ./drive.sh "$BASE" myrun 10 1                # isolated, sequential (one at a time)
#   ./drive.sh "$BASE" burst 100 50              # high-volume burst, 50 in flight
#   MODES="sync" ./drive.sh "$BASE" synconly 500 50   # hammer only the sync handler
#
# CONCURRENCY=1 => sequential & isolated (a small gap between requests).
# CONCURRENCY>1 => burst: that many requests in flight at once.
set -euo pipefail

BASE="${BASE_URL:-${1:-https://workers-log-delivery-test.myaccount.workers.dev}}"
RUN="${RUN_ID:-${2:-$(date +%s)}}"
N="${REQUESTS_PER_MODE:-${3:-10}}"
CONCURRENCY="${CONCURRENCY:-${4:-1}}"
MODES="${MODES:-sync async-timer async-fetch async-microtask sync-waituntil}"
read -r -a MODE_ARR <<< "$MODES"

total=$(( N * ${#MODE_ARR[@]} ))
echo "base=$BASE"
echo "run=$RUN  requests_per_mode=$N  concurrency=$CONCURRENCY"
echo "modes: ${MODE_ARR[*]}"
echo "total requests=$total  expected log lines per mode=$(( N * 2 ))  total expected=$(( total * 2 ))"
echo

gen_urls() {
  for mode in "${MODE_ARR[@]}"; do
    for i in $(seq 1 "$N"); do
      echo "$BASE/$mode?run=$RUN&req=$i"
    done
  done
}

# Sequential / isolated: one request at a time with a small gap.
run_sequential() {
  while IFS= read -r url; do
    curl -s -o /dev/null -w '%{http_code}\n' "$url"
    sleep 0.2
  done < <(gen_urls)
}

echo "HTTP status counts:"
if [ "$CONCURRENCY" -le 1 ]; then
  run_sequential | sort | uniq -c | sed 's/^/  /'
else
  # Burst: fire CONCURRENCY requests in flight.
  gen_urls \
    | xargs -P "$CONCURRENCY" -I{} curl -s -o /dev/null -w '%{http_code}\n' "{}" \
    | sort | uniq -c | sed 's/^/  /'
fi

echo
echo "Done. run=$RUN"
echo "Wait ~3-5 min for OTLP batches to flush, then run:"
echo "  REQUESTS_PER_MODE=$N node analyze.mjs $RUN"
