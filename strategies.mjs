export function computeRetryDelay(mode, retryIdx, baseMs, capMs, rng, prevDelay = 0) {
    if (mode === "naive") return 0;
    if (mode === "fixed") return 180;
    const exp = Math.min(capMs, baseMs * 2 ** retryIdx);
    if (mode === "exp_no_jitter") return exp;
    if (mode === "equal_jitter") {
        const half = exp / 2;
        return half + rng() * half;
    }
    if (mode === "decorrelated_jitter") {
        const prev = prevDelay > 0 ? prevDelay : baseMs;
        const upper = Math.max(baseMs, prev * 3);
        return Math.min(capMs, baseMs + rng() * (upper - baseMs));
    }
    return rng() * exp; // full_jitter
}

export const DEFAULT_STRATEGIES = [
    { name: "Naive (0ms retry)", mode: "naive", useBreaker: false },
    { name: "Fixed (180ms)", mode: "fixed", useBreaker: false },
    { name: "Exp Backoff (no jitter)", mode: "exp_no_jitter", useBreaker: false },
    { name: "Exp + Equal Jitter", mode: "equal_jitter", useBreaker: false },
    { name: "Exp + Full Jitter", mode: "full_jitter", useBreaker: false },
    { name: "Decorrelated Jitter", mode: "decorrelated_jitter", useBreaker: false },
    { name: "Full Jitter + Breaker", mode: "full_jitter", useBreaker: true },
    {
        name: "Jitter + Breaker + Budget",
        mode: "full_jitter",
        useBreaker: true,
        retryBudgetRatio: 0.2,
        retryBudgetBurst: 8,
        respectRetryAfter: true,
    },
];