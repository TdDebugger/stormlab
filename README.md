# StormLab (v0.2)

![CI](https://github.com/TdTheRealOne/stormlab/actions/workflows/ci.yml/badge.svg)

Deterministic discrete-event retry-storm simulator and interactive Canvas timeline viewer written in zero-dependency Node.js (ESM).

Models a capacity-limited upstream service with a bounded request queue, fault windows, `Retry-After` hints, client-side retry budgets, and a generation-guarded circuit breaker so you can measure retry amplification and recovery trade-offs reproducibly.

---

## Modules

| File | Role |
| :--- | :--- |
| `strategies.mjs` | Backoff formulas (`naive`, `fixed`, `exp_no_jitter`, `equal_jitter`, `full_jitter`, `decorrelated_jitter`) + 8-strategy comparison lineup |
| `sim.mjs` | Seeded PRNG, min-heap event loop, generation-guarded `CircuitBreaker`, token-bucket retry budgets, `Retry-After` support, `queueBuckets` / `breakerBuckets`, and composite `resilienceScore` (0–100) |
| `bench.mjs` | CLI benchmark table & ASCII RPS timeline supporting `--config <file.json>` and `--json` |
| `export_viewer.mjs` | Generates standalone `viewer.html` with interactive Canvas charts (RPS, queue depth, breaker state), strategy toggles, and hover readouts |
| `scenarios/` | Reproducible JSON fault profiles (`default.json`, `retry_after_storm.json`) |

---

## Quickstart

Requires Node.js (uses built-in `node:test` and `node:assert/strict` with zero `npm install`).

```bash
# Run default 8-strategy benchmark table + ASCII timeline
node bench.mjs

# Run a custom scenario profile (add --json for machine-readable output)
node bench.mjs --config scenarios/retry_after_storm.json

# Regenerate the standalone browser viewer (then open viewer.html)
node export_viewer.mjs

# Run both deterministic test suites (13 tests)
node --test sim.test.mjs sim.v02.test.mjs