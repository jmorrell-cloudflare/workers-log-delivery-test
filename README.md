# Workers Log Delivery Test Harness 

A minimal, self-contained reproduction harness.

This repo deploys a Worker that emits uniquely-tagged `console.log` lines from
several handler shapes (sync, async, microtask-only, `waitUntil`), drives traffic
at them, and then counts exactly how many lines arrived at an OTLP logs
destination — so you can measure delivery per handler shape, unambiguously.

## TL;DR result (our runs)

On a clean prod account we **could not reproduce any drop**. Purely synchronous
handlers delivered **100%** of their `console.log` lines to the OTLP logs
destination, identical to awaiting handlers — including a 1,000-line burst:

```
mode             delivered/expected   pct
sync              200/200           100.0%
async-timer       200/200           100.0%
async-fetch       200/200           100.0%
async-microtask   200/200           100.0%
sync-waituntil    200/200           100.0%
```

## What's here

| File | Purpose |
|---|---|
| `src/index.ts` | The repro Worker. 5 handler modes, each emits 2 tagged log lines. |
| `wrangler.jsonc` | Worker config |
| `drive.sh` | Sends traffic to each mode (sequential **or** high-volume burst). |
| `analyze.mjs` | Pulls payloads back from the logger and counts delivery per mode. |

Each request emits two log lines of the form:

```
REPRO run=<RUN> mode=<MODE> req=<N> seq=<1|2>
```

The handler modes:

| Mode | Behaviour |
|---|---|
| `sync` | No `await`, no I/O, no `waitUntil`. Returns immediately. (the suspect case) |
| `async-timer` | `await new Promise(r => setTimeout(r, 50))` |
| `async-fetch` | `await fetch(...)` (a real subrequest, like `await D1`) |
| `async-microtask` | `await Promise.resolve()` (a microtask turn, no real I/O) |
| `sync-waituntil` | Synchronous response, but schedules background work with `ctx.waitUntil()` |

## Prerequisites

- Node 18+ and `wrangler` (`npx wrangler` is fine).
- A Cloudflare account on a plan with Workers Observability / OTLP destinations.
- An **OTLP logs destination** (and optionally a traces destination) to receive
  the data.

## Setup

### 1. Create the destination(s) in the dashboard

Dashboard → **Workers & Pages → Observability → Telemetry destinations →
Add destination**:

- **Type:** Logs
- **Name:** `otlp-logs`
- **OTLP endpoint:** `https://workers-log-delivery-test.<subdomain>.workers.dev`
  (or your own logs endpoint)

Optionally add a traces destination named `otlp-traces` pointing
at `.../v1/traces`.

The destination **name** must match the `destinations` array in `wrangler.jsonc`.

### 2. Deploy the Worker

```bash
# pick your account interactively…
npx wrangler deploy
# …or non-interactively:
CLOUDFLARE_ACCOUNT_ID=<your_account_id> npx wrangler deploy
```

Note the deployed URL, e.g. `https://workers-log-delivery-test.<subdomain>.workers.dev`.

## Run

### Isolated / sequential

```bash
./drive.sh "https://workers-log-delivery-test.<subdomain>.workers.dev" myrun 10 1
```

### High-volume burst

```bash
# 100 requests per mode, 50 in flight at once (500 requests, 1000 log lines)
./drive.sh "https://workers-log-delivery-test.<subdomain>.workers.dev" burst 100 50
```

### Hammer only the sync handler

```bash
MODES="sync" ./drive.sh "https://workers-log-delivery-test.<subdomain>.workers.dev" synconly 500 50
```

## Analyze

OTLP destinations deliver in **batches**, not per-invocation, so wait
**~3–5 minutes** after driving traffic, then:

```bash
# REQUESTS_PER_MODE lets the analyzer compute % and list any missing lines
REQUESTS_PER_MODE=100 node analyze.mjs burst

# point at a different logger instance if you ran your own:
PAYLOAD_LOGGER_BASE=https://my-logger.example.com node analyze.mjs burst
```

The analyzer lists, per mode, how many unique `(req,seq)` lines were delivered
vs expected, the delivery percentage, duplicate count, and any missing lines.

> If you point the destination at your **own** OTLP endpoint rather than the
> otlp-payload-logger, `analyze.mjs` won't apply — count the lines however your
> endpoint exposes them. The key comparison is always **sync vs async delivery
> rate for the same `run` id**.

## Notes / gotchas

- **Batching delay:** logs/traces are delivered to OTLP destinations in batches
  a few minutes after the invocations, not immediately. Be patient before
  analyzing.
- **`head_sampling_rate`** is left at its default of `1` (no sampling), matching
  the ticket. Lower values legitimately reduce delivery.
</content>
</invoke>
