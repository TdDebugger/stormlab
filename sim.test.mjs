import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createRng, runScenario } from "./sim.mjs";

describe("StormLab deterministic simulator", () => {
    it("createRng is deterministic per seed and bounded to [0, 1)", () => {
        const a = createRng(2026);
        const b = createRng(2026);
        const c = createRng(9999);

        const seqA = Array.from({ length: 10 }, () => a());
        const seqB = Array.from({ length: 10 }, () => b());
        const seqC = Array.from({ length: 10 }, () => c());

        assert.deepEqual(seqA, seqB);
        assert.notDeepEqual(seqA, seqC);
        for (const val of seqA) {
            assert.ok(val >= 0 && val < 1, `Expected value in [0, 1), got ${val}`);
        }
    });

    it("runScenario produces identical metrics across repeated runs", () => {
        const strategy = { name: "Full Jitter + Breaker", mode: "full_jitter", useBreaker: true };
        const first = runScenario(strategy, { seed: 2026 });
        const second = runScenario(strategy, { seed: 2026 });

        assert.deepEqual(first, second);
    });

    it("zero-fault scenario has 1.0x amplification, 100% success, and exact bucket sizing", () => {
        const res = runScenario(
            { name: "Naive", mode: "naive", useBreaker: false },
            {
                durationMs: 1000,
                arrivalIntervalMs: 50,
                maxConcurrency: 4,
                serviceMs: 50,
                faultErrorRate: 0,
                bucketMs: 250,
            }
        );

        assert.equal(res.totalRequests, 20);
        assert.equal(res.upstreamCalls, 20);
        assert.equal(res.amplification, 1);
        assert.equal(res.overloadDrops, 0);
        assert.equal(res.breakerFastFails, 0);
        assert.equal(res.successRate, 100);
        assert.equal(res.postFaultSuccessRate, 100);
        assert.ok(Math.abs(res.p95LatencyMs - 50) < 1e-6);
        assert.equal(res.buckets.length, 4);

        const partial = runScenario(
            { name: "Naive", mode: "naive", useBreaker: false },
            { durationMs: 1050, bucketMs: 250, faultErrorRate: 0 }
        );
        assert.equal(partial.buckets.length, 5);
    });

    it("amplifies upstream calls to (1 + maxRetries)x under 100% fault with spare capacity", () => {
        const res = runScenario(
            { name: "Naive", mode: "naive", useBreaker: false },
            {
                durationMs: 2000,
                arrivalIntervalMs: 20,
                maxConcurrency: 1000,
                maxQueue: 1000,
                faultStartMs: 0,
                faultEndMs: 100000,
                faultErrorRate: 1.0,
                faultServiceMs: 10,
                maxRetries: 3,
            }
        );

        assert.equal(res.totalRequests, 100);
        assert.equal(res.upstreamCalls, 400);
        assert.equal(res.amplification, 4);
        assert.equal(res.successRate, 0);
        assert.equal(res.overloadDrops, 0);
        assert.equal(res.breakerFastFails, 0);
    });

    it("full jitter cuts peak upstream RPS compared to naive instant retries", () => {
        const shared = {
            seed: 2026,
            durationMs: 2000,
            arrivalIntervalMs: 20,
            maxConcurrency: 1000,
            maxQueue: 1000,
            faultStartMs: 0,
            faultEndMs: 100000,
            faultErrorRate: 1.0,
            faultServiceMs: 10,
            maxRetries: 5,
            baseMs: 100,
            capMs: 1600,
        };

        const naive = runScenario({ name: "Naive", mode: "naive", useBreaker: false }, shared);
        const jitter = runScenario(
            { name: "Full Jitter", mode: "full_jitter", useBreaker: false },
            shared
        );

        assert.ok(
            jitter.peakRps < naive.peakRps,
            `Expected jitter peak (${jitter.peakRps}) < naive peak (${naive.peakRps})`
        );
    });

    it("queue saturation causes overload drops and retry amplification", () => {
        const res = runScenario(
            { name: "Naive", mode: "naive", useBreaker: false },
            {
                durationMs: 500,
                arrivalIntervalMs: 10,
                maxConcurrency: 1,
                maxQueue: 1,
                serviceMs: 100,
                faultErrorRate: 0,
                maxRetries: 2,
            }
        );

        assert.ok(res.overloadDrops > 0);
        assert.ok(res.amplification > 1);
    });

    it("circuit breaker fast-fails during outage and recovers after fault ends", () => {
        const outageCfg = {
            durationMs: 2000,
            arrivalIntervalMs: 20,
            maxConcurrency: 1000,
            maxQueue: 1000,
            faultStartMs: 0,
            faultEndMs: 100000,
            faultErrorRate: 1.0,
            faultServiceMs: 10,
            maxRetries: 3,
        };

        const noBreaker = runScenario(
            { name: "Naive", mode: "naive", useBreaker: false },
            outageCfg
        );
        const withBreaker = runScenario(
            { name: "Breaker", mode: "naive", useBreaker: true },
            outageCfg
        );

        assert.ok(withBreaker.breakerFastFails > 0);
        assert.ok(withBreaker.upstreamCalls < noBreaker.upstreamCalls);

        const recovery = runScenario(
            { name: "Breaker Recovery", mode: "naive", useBreaker: true },
            {
                durationMs: 2500,
                arrivalIntervalMs: 20,
                maxConcurrency: 10,
                maxQueue: 20,
                serviceMs: 10,
                faultServiceMs: 10,
                faultStartMs: 0,
                faultEndMs: 300,
                faultErrorRate: 1.0,
                maxRetries: 0,
            }
        );

        assert.ok(recovery.breakerFastFails > 0);
        assert.ok(recovery.postFaultSuccessRate > 50 && recovery.postFaultSuccessRate < 100);
    });
});