#!/usr/bin/env node
// Pulls received OTLP log payloads from an otlp-payload-logger instance and
// counts how many REPRO log lines arrived per handler mode for a given run id.
//
// Usage:
//   node analyze.mjs <RUN_ID>
//
// Env vars:
//   PAYLOAD_LOGGER_BASE   base URL of the payload logger
//                         (default https://my-logger.example.com)
//   REQUESTS_PER_MODE     expected requests per mode; if set, prints delivery %
//                         and lists any missing (req/seq) lines.
//
// Each emitted line looks like:
//   REPRO run=<RUN> mode=<MODE> req=<N> seq=<1|2>

const RUN = process.argv[2];
const BASE = process.env.PAYLOAD_LOGGER_BASE || "https://my-logger.example.com";
const EXPECTED_PER_MODE = process.env.REQUESTS_PER_MODE
  ? parseInt(process.env.REQUESTS_PER_MODE, 10)
  : null;

if (!RUN) {
  console.error("usage: node analyze.mjs <RUN_ID>");
  console.error("  env: PAYLOAD_LOGGER_BASE, REQUESTS_PER_MODE");
  process.exit(1);
}

const MODES = [
  "sync",
  "async-timer",
  "async-fetch",
  "async-microtask",
  "sync-waituntil",
];

const LINE_RE = /REPRO run=(\S+) mode=(\S+) req=(\S+) seq=(\S+)/;

function extractLogBodies(full) {
  const bodies = [];
  const rls = full?.payload?.resourceLogs ?? full?.resourceLogs ?? [];
  for (const rl of rls) {
    for (const sl of rl.scopeLogs ?? rl.scope_logs ?? []) {
      for (const lr of sl.logRecords ?? sl.log_records ?? []) {
        const b = lr.body ?? {};
        const s =
          b.stringValue ??
          b.string_value ??
          (typeof b === "string" ? b : JSON.stringify(b));
        if (typeof s === "string") bodies.push(s);
      }
    }
  }
  return bodies;
}

const listRes = await fetch(`${BASE}/api/payloads?limit=10000`);
if (!listRes.ok) {
  console.error("failed to list payloads:", listRes.status);
  process.exit(1);
}
const list = await listRes.json();
const logPayloads = list.filter((p) => p.type === "logs");

const unique = new Map(); // mode -> Set("req/seq")
const dupes = new Map(); // mode -> count of duplicate deliveries
let totalLines = 0;
let scanned = 0;

for (const meta of logPayloads) {
  const res = await fetch(`${BASE}/api/payloads/${meta.id}`);
  if (!res.ok) continue;
  const full = await res.json();
  scanned++;
  for (const body of extractLogBodies(full)) {
    const m = body.match(LINE_RE);
    if (!m) continue;
    const [, run, mode, req, seq] = m;
    if (run !== RUN) continue;
    totalLines++;
    if (!unique.has(mode)) unique.set(mode, new Set());
    const key = `${req}/${seq}`;
    if (unique.get(mode).has(key)) {
      dupes.set(mode, (dupes.get(mode) ?? 0) + 1);
    } else {
      unique.get(mode).add(key);
    }
  }
}

console.log(`run=${RUN}`);
console.log(`payload logger: ${BASE}`);
console.log(
  `scanned ${scanned} log payloads, matched ${totalLines} REPRO lines for this run\n`,
);

const expectedLines = EXPECTED_PER_MODE != null ? EXPECTED_PER_MODE * 2 : null;
const header =
  expectedLines != null
    ? "mode             delivered/expected   pct    dupes"
    : "mode             unique_lines_delivered   dupes";
console.log(header);

let allModes = new Set([...MODES, ...unique.keys()]);
for (const mode of allModes) {
  const got = unique.get(mode)?.size ?? 0;
  const d = dupes.get(mode) ?? 0;
  if (expectedLines != null) {
    const pct = ((got / expectedLines) * 100).toFixed(1);
    console.log(
      `${mode.padEnd(16)} ${String(got).padStart(4)}/${String(expectedLines).padEnd(6)}        ${pct.padStart(5)}%  ${d}`,
    );
  } else {
    console.log(
      `${mode.padEnd(16)} ${String(got).padStart(6)}                 ${d}`,
    );
  }
}

// If we know how many were expected, list any missing lines per mode.
if (EXPECTED_PER_MODE != null) {
  let anyMissing = false;
  for (const mode of MODES) {
    const got = unique.get(mode) ?? new Set();
    const missing = [];
    for (let req = 1; req <= EXPECTED_PER_MODE; req++) {
      for (const seq of [1, 2]) {
        if (!got.has(`${req}/${seq}`)) missing.push(`${req}/${seq}`);
      }
    }
    if (missing.length) {
      anyMissing = true;
      console.log(
        `\nMISSING ${mode} (${missing.length}): ${missing.slice(0, 40).join(", ")}${missing.length > 40 ? " …" : ""}`,
      );
    }
  }
  if (!anyMissing)
    console.log("\nNo missing lines — 100% delivery across all modes.");
}
