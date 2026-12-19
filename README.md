# StormLab (v0.1)

Deterministic discrete-event retry-storm simulator written in zero-dependency Node.js (ESM).

Models a capacity-limited upstream service with a bounded request queue and an injected fault window so you can measure—rather than guess—how retry amplification, backoff jitter, and circuit breaking behave under pressure.

---

## Why This Exists

Retries protect against rare blips, but during an outage they multiply load across the failing service. Exponential backoff without jitter still clusters retry waves on the same schedule; adding jitter spreads spikes out, and pairing retries with a circuit breaker sheds load locally before queues saturate.

---

## Architecture (`sim.mjs`)

* **Deterministic PRNG (`createRng`)** — Seeded generator so every strategy sees the exact same request arrivals and fault rolls.
* **Min-heap event loop** — Simulates `ARRIVE`, `RETRY`, and `FINISH` events in exact timestamp order with configurable concurrency, bounded queue (`maxQueue`), and fault window (`faultStartMs`–`faultEndMs`).
* **Strategies compared (`bench.mjs`)**
  1. `Naive (0ms retry)` — Immediate retry storm
  2. `Fixed (180ms)` — Constant retry delay
  3. `Exp Backoff (no jitter)` — Capped exponential delay (`min(cap, base * 2^attempt)`)
  4. `Exp + Full Jitter` — `random(0, min(cap, base * 2^attempt))`
  5. `Full Jitter + Breaker` — Adds a generation-guarded `closed` → `open` → `half_open` circuit breaker so stale in-flight requests cannot corrupt recovery probes

---

## Quickstart

Requires Node.js (uses built-in `node:test` and `node:assert/strict` with zero external packages).

```bash
# Run the 5-strategy retry-storm benchmark and ASCII RPS timeline
node bench.mjs

# Run the deterministic unit & invariant test suite (7 tests)
node --test sim.test.mjs