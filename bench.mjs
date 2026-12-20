import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { runScenario } from "./sim.mjs";
import { DEFAULT_STRATEGIES } from "./strategies.mjs";

const CHARS = "_.-:=+*#";

function toSparkline(buckets, globalMax) {
  return buckets
    .map((val) => {
      if (globalMax <= 0) return "_";
      const ratio = val / globalMax;
      const idx = Math.min(CHARS.length - 1, Math.floor(ratio * (CHARS.length - 1)));
      return CHARS[idx];
    })
    .join("");
}

function parseArgs(argv) {
  let configPath = null;
  const asJson = argv.includes("--json");
  const idx = argv.indexOf("--config");
  if (idx !== -1 && argv[idx + 1]) {
    configPath = argv[idx + 1];
  }
  return { asJson, configPath };
}

const { asJson, configPath } = parseArgs(process.argv.slice(2));
const rawConfig = configPath
  ? JSON.parse(readFileSync(resolve(configPath), "utf8"))
  : {};
const { scenarioName = "Default Outage (50 req/s, 90% 503)", ...simConfig } = rawConfig;

const results = DEFAULT_STRATEGIES.map((strategy) => runScenario(strategy, simConfig));

if (asJson) {
  console.log(JSON.stringify({ scenarioName, config: simConfig, results }, null, 2));
  process.exit(0);
}

const durationMs = simConfig.durationMs ?? 8000;
const bucketMs = simConfig.bucketMs ?? 250;
const faultStartMs = simConfig.faultStartMs ?? 1000;
const faultEndMs = simConfig.faultEndMs ?? 2500;
const globalMaxBucket = Math.max(...results.flatMap((r) => r.buckets), 1);

console.log(`StormLab v0.2 | ${scenarioName}\n`);
console.log(
  `${"STRATEGY".padEnd(26)} ${"AMP".padStart(5)} ${"DROPS".padStart(6)} ${"FASTF".padStart(6)} ${"BUDG".padStart(5)} ${"OK%".padStart(6)} ${"POST%".padStart(6)} ${"P95".padStart(5)} ${"PEAK".padStart(6)} ${"SCORE".padStart(6)}`
);
console.log("-".repeat(92));

for (const r of results) {
  console.log(
    `${r.name.padEnd(26)} ` +
    `${r.amplification.toFixed(2).padStart(4)}x ` +
    `${String(r.overloadDrops).padStart(6)} ` +
    `${String(r.breakerFastFails).padStart(6)} ` +
    `${String(r.budgetExhausted).padStart(5)} ` +
    `${r.successRate.toFixed(1).padStart(5)}% ` +
    `${r.postFaultSuccessRate.toFixed(1).padStart(5)}% ` +
    `${r.p95LatencyMs.toFixed(0).padStart(5)} ` +
    `${String(Math.round(r.peakRps)).padStart(5)}r ` +
    `${r.resilienceScore.toFixed(1).padStart(6)}`
  );
}

const faultStartIdx = Math.max(0, Math.floor(faultStartMs / bucketMs));
const faultEndIdx = Math.min(Math.ceil(durationMs / bucketMs), Math.ceil(faultEndMs / bucketMs));
const marker =
  " ".repeat(faultStartIdx) + "^".repeat(Math.max(1, faultEndIdx - faultStartIdx));

console.log(
  `\nUpstream RPS timeline (0s -> ${(durationMs / 1000).toFixed(1)}s, ${bucketMs}ms buckets; fault window marked with ^):`
);
console.log(`${"".padEnd(27)}${marker}`);
for (const r of results) {
  console.log(`${r.name.padEnd(26)} ${toSparkline(r.buckets, globalMaxBucket)}`);
}
console.log(
  `\nScale: '_' = 0 req/s ... '#' = ${Math.round(globalMaxBucket * (1000 / bucketMs))} req/s`
);