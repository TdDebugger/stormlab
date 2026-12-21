# StormLab — Design Notes

## What problem this solves
When an upstream service briefly fails and clients retry immediately, retry traffic multiplies load and keeps the server knocked over even after the original outage ends. StormLab simulates that pile-up deterministically so different retry and circuit-breaker policies can be compared side by side.

## Why I built it this way
- **Discrete-event `MinHeap` instead of `setTimeout`:** Real timers are slow and jittery depending on OS scheduling. Pulling events off a min-heap ordered by `(time, seq)` runs an 8-second simulated outage in milliseconds with exact tie-breaking.
- **Seeded PRNG (`createRng`):** Using a fixed seed instead of `Math.random()` means every run and `node:test` assertion is reproducible across machines.
- **Generation-guarded `CircuitBreaker`:** Each state transition increments `generation`. Stale in-flight requests that started before the breaker opened/switched are ignored when they finish, avoiding accidental resets or double-trips.
- **Separate `strategies.mjs` + standalone `viewer.html`:** Keeping delay formulas pure (`naive`, `fixed`, `exp_no_jitter`, `equal_jitter`, `full_jitter`, `decorrelated_jitter`) makes unit testing simple, and generating one self-contained HTML file avoids any build step or server.

## Known limits and how it breaks
- **Single-hop topology:** Models one client stream hitting one upstream queue, so it misses cascading retries across chains like `A → B → C`.
- **Consecutive-failure breaker:** Five straight failures trip the breaker, whereas an alternating pattern (fail, success, fail, success) keeps it closed even at ~50% error rate.
- **Token refill approximation:** `retryTokens` refills on new arrivals rather than strictly on healthy responses, which behaves more generously than ratio-based budgets during a total outage.
- **Fixed service times and heuristic score:** `serviceMs` and `faultServiceMs` are constants rather than realistic tail distributions, and `resilienceScore` weights (45 / 25 / 15 / 15) are rule-of-thumb choices rather than tied to a formal SLO.

## What I'd change next
1. Swap consecutive-failure counting for a sliding time/count window error-rate threshold.
2. Add a 2- or 3-hop dependency graph to show how retry amplification multiplies across services.
3. Sample service latency from a log-normal or bimodal distribution instead of fixed constants.
