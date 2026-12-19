import { runScenario } from "./sim.mjs";

const STRATEGIES = [
  { name: "Naive (0ms retry)", mode: "naive", useBreaker: false },
  { name: "Fixed (180ms)", mode: "fixed", useBreaker: false },
  { name: "Exp Backoff (no jitter)", mode: "exp_no_jitter", useBreaker: false },
  { name: "Exp + Full Jitter", mode: "full_jitter", useBreaker: false },
  { name: "Full Jitter + Breaker", mode: "full_jitter", useBreaker: true },
];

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

const results = STRATEGIES.map((strategy) => runScenario(strategy));
const globalMaxBucket = Math.max(...results.flatMap((r) => r.buckets), 1);

console.log(
  "StormLab v0.1 | 400 reqs (50 req/s) | Cap: 80 req/s | Fault: 1.0s-2.5s (90% 503)\n"
);
console.log(
  `${"STRATEGY".padEnd(25)} ${"AMP".padStart(5)} ${"DROPS".padStart(6)} ${"FASTF".padStart(6)} ${"OK%".padStart(6)} ${"POST%".padStart(6)} ${"P95ms".padStart(6)} ${"PEAK".padStart(6)} ${"TAILms".padStart(7)}`
);
console.log("-".repeat(86));

for (const r of results) {
  console.log(
    `${r.name.padEnd(25)} ` +
      `${r.amplification.toFixed(2).padStart(4)}x ` +
      `${String(r.overloadDrops).padStart(6)} ` +
      `${String(r.breakerFastFails).padStart(6)} ` +
      `${r.successRate.toFixed(1).padStart(5)}% ` +
      `${r.postFaultSuccessRate.toFixed(1).padStart(5)}% ` +
      `${r.p95LatencyMs.toFixed(0).padStart(6)} ` +
      `${String(Math.round(r.peakRps)).padStart(5)}r ` +
      `${String(r.postFaultStormMs).padStart(7)}`
  );
}

console.log("\nUpstream RPS timeline (0s -> 8s, 250ms buckets; fault window marked with ^):");
console.log(`${"".padEnd(25)}     ^^^^^^`);
for (const r of results) {
  console.log(`${r.name.padEnd(25)} ${toSparkline(r.buckets, globalMaxBucket)}`);
}
console.log(`\nScale: '_' = 0 req/s ... '#' = ${Math.round(globalMaxBucket * 4)} req/s`);