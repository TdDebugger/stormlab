import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { createRng, runScenario } from "./sim.mjs";
import { DEFAULT_STRATEGIES, computeRetryDelay } from "./strategies.mjs";

describe("StormLab v0.2 resilience upgrades", () => {
    it("equal_jitter stays in [exp/2, exp] and decorrelated_jitter stays in [base, min(cap, 3*prev)]", () => {
        const rng = createRng(77);
        for (let i = 0; i < 40; i += 1) {
            const eq = computeRetryDelay("equal_jitter", 2, 80, 1600, rng);
            assert.ok(eq >= 160 && eq <= 320, `equal_jitter out of range: ${eq}`);

            const dec = computeRetryDelay("decorrelated_jitter", 1, 80, 1600, rng, 120);
            assert.ok(dec >= 80 && dec <= 360, `decorrelated_jitter out of range: ${dec}`);
        }
    });

    it("retryBudgetRatio caps retry amplification and records budgetExhausted", () => {
        const cfg = {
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
        };

        const unbounded = runScenario(
            { name: "Unbounded", mode: "full_jitter", useBreaker: false },
            cfg
        );
        const budgeted = runScenario(
            {
                name: "Budgeted",
                mode: "full_jitter",
                useBreaker: false,
                retryBudgetRatio: 0.2,
                retryBudgetBurst: 5,
            },
            cfg
        );

        assert.equal(unbounded.upstreamCalls, 600);
        assert.ok(budgeted.upstreamCalls <= 125, `expected <= 125, got ${budgeted.upstreamCalls}`);
        assert.ok(budgeted.budgetExhausted > 0);
        assert.ok(budgeted.upstreamCalls < unbounded.upstreamCalls);
    });

    it("respectRetryAfter honors server delay hint and cuts peak RPS during fault", () => {
        const cfg = {
            seed: 2026,
            durationMs: 3000,
            arrivalIntervalMs: 20,
            maxConcurrency: 1000,
            maxQueue: 1000,
            faultStartMs: 1000,
            faultEndMs: 2000,
            faultErrorRate: 1.0,
            faultServiceMs: 10,
            faultRetryAfterMs: 600,
            maxRetries: 2,
            baseMs: 20,
            capMs: 100,
        };

        const ignored = runScenario(
            { name: "Ignore Retry-After", mode: "naive", useBreaker: false, respectRetryAfter: false },
            cfg
        );
        const honored = runScenario(
            { name: "Honor Retry-After", mode: "naive", useBreaker: false, respectRetryAfter: true },
            cfg
        );

        assert.ok(
            honored.peakRps < ignored.peakRps,
            `expected honored peak (${honored.peakRps}) < ignored peak (${ignored.peakRps})`
        );
    });

    it("preserves exact request accounting invariant across all DEFAULT_STRATEGIES", () => {
        for (const strategy of DEFAULT_STRATEGIES) {
            const res = runScenario(strategy);
            assert.equal(
                res.successCount + res.failedCount,
                res.totalRequests,
                `accounting mismatch for ${strategy.name}`
            );
            assert.ok(res.resilienceScore >= 0 && res.resilienceScore <= 100);
            assert.equal(res.queueBuckets.length, res.buckets.length);
            assert.equal(res.breakerBuckets.length, res.buckets.length);
        }
    });

    it("scores zero-fault scenario at 100 and marks breakerBuckets OPEN (2) during outage", () => {
        const healthy = runScenario(
            { name: "Healthy", mode: "full_jitter", useBreaker: true },
            { durationMs: 1000, arrivalIntervalMs: 50, maxConcurrency: 4, serviceMs: 50, faultErrorRate: 0 }
        );
        assert.equal(healthy.resilienceScore, 100);
        assert.equal(Math.max(...healthy.breakerBuckets), 0);

        const outage = runScenario(
            { name: "Outage", mode: "full_jitter", useBreaker: true },
            {
                durationMs: 2000,
                arrivalIntervalMs: 20,
                maxConcurrency: 1000,
                maxQueue: 1000,
                faultStartMs: 0,
                faultEndMs: 100000,
                faultErrorRate: 1.0,
                faultServiceMs: 10,
            }
        );
        assert.equal(Math.max(...outage.breakerBuckets), 2);
    });

    it("scenario JSON configs parse cleanly and feed runScenario", () => {
        const cfg = JSON.parse(readFileSync("./scenarios/retry_after_storm.json", "utf8"));
        const { scenarioName, ...simCfg } = cfg;
        assert.ok(typeof scenarioName === "string" && scenarioName.length > 0);
        const res = runScenario(DEFAULT_STRATEGIES[7], simCfg);
        assert.ok(res.totalRequests > 0);
    });
});