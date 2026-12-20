import { computeRetryDelay } from "./strategies.mjs";

export function createRng(seed = 42) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class MinHeap {
  constructor(compare) {
    this.compare = compare;
    this.data = [];
  }

  get size() {
    return this.data.length;
  }

  push(item) {
    this.data.push(item);
    this._siftUp(this.data.length - 1);
  }

  pop() {
    if (this.data.length === 0) return undefined;
    const top = this.data[0];
    const last = this.data.pop();
    if (this.data.length > 0) {
      this.data[0] = last;
      this._siftDown(0);
    }
    return top;
  }

  _siftUp(idx) {
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.compare(this.data[idx], this.data[parent]) >= 0) break;
      [this.data[idx], this.data[parent]] = [this.data[parent], this.data[idx]];
      idx = parent;
    }
  }

  _siftDown(idx) {
    const len = this.data.length;
    while (true) {
      let smallest = idx;
      const left = idx * 2 + 1;
      const right = left + 1;
      if (left < len && this.compare(this.data[left], this.data[smallest]) < 0) {
        smallest = left;
      }
      if (right < len && this.compare(this.data[right], this.data[smallest]) < 0) {
        smallest = right;
      }
      if (smallest === idx) break;
      [this.data[idx], this.data[smallest]] = [this.data[smallest], this.data[idx]];
      idx = smallest;
    }
  }
}

class CircuitBreaker {
  constructor({ failureThreshold = 5, recoveryMs = 500, successThreshold = 2 }) {
    this.failureThreshold = failureThreshold;
    this.recoveryMs = recoveryMs;
    this.successThreshold = successThreshold;
    this.state = "closed";
    this.consecutiveFailures = 0;
    this.halfOpenSuccesses = 0;
    this.openedAt = 0;
    this.probeInFlight = false;
    this.generation = 0;
  }

  tryAcquire(now) {
    if (this.state === "closed") {
      return { allowed: true, gen: this.generation };
    }
    if (this.state === "open") {
      if (now - this.openedAt >= this.recoveryMs) {
        this.state = "half_open";
        this.probeInFlight = true;
        this.halfOpenSuccesses = 0;
        this.generation += 1;
        return { allowed: true, gen: this.generation };
      }
      return { allowed: false, gen: this.generation };
    }
    if (this.probeInFlight) {
      return { allowed: false, gen: this.generation };
    }
    this.probeInFlight = true;
    return { allowed: true, gen: this.generation };
  }

  recordSuccess(gen) {
    if (gen !== this.generation || this.state === "open") return;
    if (this.state === "half_open") {
      this.probeInFlight = false;
      this.halfOpenSuccesses += 1;
      if (this.halfOpenSuccesses >= this.successThreshold) {
        this.state = "closed";
        this.consecutiveFailures = 0;
        this.halfOpenSuccesses = 0;
        this.generation += 1;
      }
      return;
    }
    this.consecutiveFailures = 0;
  }

  recordFailure(now, gen) {
    if (gen !== this.generation || this.state === "open") return;
    if (this.state === "half_open") {
      this.probeInFlight = false;
      this.state = "open";
      this.openedAt = now;
      this.halfOpenSuccesses = 0;
      this.consecutiveFailures = 1;
      this.generation += 1;
      return;
    }
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.failureThreshold) {
      this.state = "open";
      this.openedAt = now;
      this.generation += 1;
    }
  }
}

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export function runScenario(strategy, config = {}) {
  const {
    seed = 2026,
    durationMs = 8000,
    arrivalIntervalMs = 20, // 50 req/s steady load
    maxConcurrency = 4, // 80 req/s healthy capacity at 50ms serviceMs
    serviceMs = 50,
    faultServiceMs = 30,
    faultRetryAfterMs = 0,
    maxQueue = 12,
    faultStartMs = 1000,
    faultEndMs = 2500,
    faultErrorRate = 0.9,
    maxRetries = 5,
    baseMs = 80,
    capMs = 1600,
    bucketMs = 250,
  } = config;

  const rng = createRng(seed);
  const events = new MinHeap((a, b) => a.time - b.time || a.seq - b.seq);
  const bucketCount = Math.ceil(durationMs / bucketMs);
  const buckets = new Array(bucketCount).fill(0);
  const queueBuckets = new Array(bucketCount).fill(0);
  const breakerBuckets = new Array(bucketCount).fill(0);
  const queue = [];

  const breaker = strategy.useBreaker
    ? new CircuitBreaker({ failureThreshold: 5, recoveryMs: 500, successThreshold: 2 })
    : null;

  const hasRetryBudget = typeof strategy.retryBudgetRatio === "number";
  const maxBudgetTokens = strategy.retryBudgetBurst ?? 10;
  let retryTokens = hasRetryBudget ? maxBudgetTokens : Infinity;

  let seq = 0;
  let active = 0;
  let totalRequests = 0;
  let upstreamCalls = 0;
  let overloadDrops = 0;
  let breakerFastFails = 0;
  let budgetExhausted = 0;
  let successCount = 0;
  let failedCount = 0;
  let postFaultTotal = 0;
  let postFaultOk = 0;
  let lastOverloadAt = -1;
  let lastBucket = -1;
  let lastState = 0;
  const successLatencies = [];

  const stateCode = () => {
    if (!breaker) return 0;
    if (breaker.state === "open") return 2;
    if (breaker.state === "half_open") return 1;
    return 0;
  };

  const pushEvent = (time, type, payload) => {
    events.push({ time, seq: seq++, type, payload });
  };

  for (let t = 0; t < durationMs; t += arrivalIntervalMs) {
    totalRequests += 1;
    const jitteredStart = t + (rng() - 0.5) * 4;
    const startTime = Math.max(0, jitteredStart);
    pushEvent(startTime, "ARRIVE", {
      id: totalRequests,
      startTime,
      attempts: 0,
      lastDelay: 0,
      isPostFault: startTime >= faultEndMs,
    });
  }

  const handleRequestFailure = (req, now, retryAfterMs = 0) => {
    if (req.attempts - 1 < maxRetries) {
      if (hasRetryBudget) {
        if (retryTokens < 1) {
          budgetExhausted += 1;
          failedCount += 1;
          return;
        }
        retryTokens -= 1;
      }
      const retryIdx = req.attempts - 1;
      const backoffDelay = computeRetryDelay(
        strategy.mode,
        retryIdx,
        baseMs,
        capMs,
        rng,
        req.lastDelay
      );
      const delay =
        strategy.respectRetryAfter && retryAfterMs > 0
          ? Math.max(backoffDelay, retryAfterMs)
          : backoffDelay;
      req.lastDelay = delay;
      pushEvent(now + delay, "RETRY", req);
    } else {
      failedCount += 1;
    }
  };

  const dispatchQueue = (now) => {
    while (active < maxConcurrency && queue.length > 0) {
      const job = queue.shift();
      active += 1;
      const inFault = now >= faultStartMs && now < faultEndMs;
      const isFaultErr = inFault && rng() < faultErrorRate;
      const duration = isFaultErr ? faultServiceMs : serviceMs;
      pushEvent(now + duration, "FINISH", {
        req: job.req,
        ok: !isFaultErr,
        gen: job.gen,
        retryAfterMs: isFaultErr ? faultRetryAfterMs : 0,
      });
    }
  };

  const executeAttempt = (req, now, evBucket, gen) => {
    req.attempts += 1;
    upstreamCalls += 1;

    if (evBucket >= 0 && evBucket < bucketCount) {
      buckets[evBucket] += 1;
    }

    if (queue.length >= maxQueue) {
      overloadDrops += 1;
      lastOverloadAt = Math.max(lastOverloadAt, now);
      if (breaker) breaker.recordFailure(now, gen);
      handleRequestFailure(req, now, 0);
    } else {
      queue.push({ req, gen });
      if (evBucket >= 0 && evBucket < bucketCount) {
        queueBuckets[evBucket] = Math.max(queueBuckets[evBucket], queue.length);
      }
      dispatchQueue(now);
    }
  };

  while (events.size > 0) {
    const ev = events.pop();
    const now = ev.time;
    const evBucket = Math.floor(now / bucketMs);

    if (ev.type === "ARRIVE" || ev.type === "RETRY") {
      const req = ev.payload;
      if (ev.type === "ARRIVE") {
        if (req.isPostFault) postFaultTotal += 1;
        if (hasRetryBudget) {
          retryTokens = Math.min(maxBudgetTokens, retryTokens + strategy.retryBudgetRatio);
        }
      }

      if (breaker) {
        const permit = breaker.tryAcquire(now);
        if (!permit.allowed) {
          breakerFastFails += 1;
          failedCount += 1;
        } else {
          executeAttempt(req, now, evBucket, permit.gen);
        }
      } else {
        executeAttempt(req, now, evBucket, 0);
      }
    } else if (ev.type === "FINISH") {
      active -= 1;
      const { req, ok, gen, retryAfterMs } = ev.payload;
      if (breaker) {
        if (ok) breaker.recordSuccess(gen);
        else breaker.recordFailure(now, gen);
      }

      if (ok) {
        successCount += 1;
        if (req.isPostFault) postFaultOk += 1;
        successLatencies.push(now - req.startTime);
      } else {
        handleRequestFailure(req, now, retryAfterMs);
      }

      dispatchQueue(now);
    }

    if (evBucket >= 0 && evBucket < bucketCount) {
      const cur = stateCode();
      for (let i = lastBucket + 1; i < evBucket; i += 1) {
        breakerBuckets[i] = Math.max(breakerBuckets[i], lastState);
      }
      breakerBuckets[evBucket] = Math.max(breakerBuckets[evBucket], lastState, cur);
      lastState = cur;
      lastBucket = Math.max(lastBucket, evBucket);
    }
  }

  for (let i = lastBucket + 1; i < bucketCount; i += 1) {
    breakerBuckets[i] = Math.max(breakerBuckets[i], lastState);
  }

  const peakBucketCalls = Math.max(...buckets, 0);
  const peakRps = peakBucketCalls * (1000 / bucketMs);
  const postFaultStormMs =
    lastOverloadAt >= faultEndMs ? Math.round(lastOverloadAt - faultEndMs) : 0;
  const amplification = upstreamCalls / totalRequests;
  const successRate = (successCount / totalRequests) * 100;
  const postFaultSuccessRate = postFaultTotal > 0 ? (postFaultOk / postFaultTotal) * 100 : 100;

  const okScore = 0.45 * successRate;
  const postScore = 0.25 * postFaultSuccessRate;
  const ampScore = Math.max(0, 15 - Math.max(0, (amplification - 1) * 10));
  const dropRatePct = (overloadDrops / Math.max(1, upstreamCalls)) * 100;
  const dropScore = Math.max(0, 15 - dropRatePct * 0.5);
  const resilienceScore = Number(
    Math.min(100, Math.max(0, okScore + postScore + ampScore + dropScore)).toFixed(1)
  );

  return {
    name: strategy.name,
    totalRequests,
    upstreamCalls,
    amplification,
    overloadDrops,
    breakerFastFails,
    budgetExhausted,
    successCount,
    failedCount,
    successRate,
    postFaultSuccessRate,
    p95LatencyMs: percentile(successLatencies, 95),
    peakRps,
    postFaultStormMs,
    resilienceScore,
    buckets,
    queueBuckets,
    breakerBuckets,
  };
}