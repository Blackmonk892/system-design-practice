import { performance } from "node:perf_hooks";
import { TokenBucket } from "../src/algorithms/token-bucket.js";
import { LeakyBucket } from "../src/algorithms/leaky-bucket.js";
import {
  SlidingWindowLog,
  SlidingWindowCounter,
} from "../src/algorithms/sliding-window.js";

function createClock(startMs = 1_700_000_000_000) {
  let nowMs = startMs;
  return {
    now: () => nowMs,
    advanceMs: (deltaMs) => {
      nowMs += deltaMs;
    },
  };
}

function measureHeapDeltaMb(fn) {
  if (typeof global.gc === "function") {
    global.gc();
  }
  const beforeBytes = process.memoryUsage().heapUsed;
  const result = fn();
  if (typeof global.gc === "function") {
    global.gc();
  }
  const afterBytes = process.memoryUsage().heapUsed;
  return {
    result,
    deltaMb: Number(((afterBytes - beforeBytes) / (1024 * 1024)).toFixed(3)),
  };
}

function benchmarkThroughput(iterations, stepFn) {
  const start = performance.now();
  let allowedCount = 0;
  let rejectedCount = 0;

  for (let i = 0; i < iterations; i += 1) {
    const res = stepFn(i);
    const ok = Boolean(res.allowed ?? res.accepted);
    if (ok) {
      allowedCount += 1;
    } else {
      rejectedCount += 1;
    }
  }

  const elapsedMs = performance.now() - start;
  const opsPerSec = Math.round(
    (iterations / Math.max(elapsedMs, 0.001)) * 1000,
  );

  return {
    iterations,
    elapsedMs: Number(elapsedMs.toFixed(2)),
    opsPerSec,
    allowedCount,
    rejectedCount,
  };
}

function runAccuracyComparison() {
  const windowMs = 10_000;
  const limit = 10;

  const logClock = createClock(100_000);
  const counterClock = createClock(100_000);

  const exactLog = new SlidingWindowLog({
    limit,
    windowMs,
    clock: logClock.now,
  });
  const approxCounter = new SlidingWindowCounter({
    limit,
    windowMs,
    clock: counterClock.now,
  });

  // Burst 8 requests right near the end of window 1 (at 108.5s)
  logClock.advanceMs(8500);
  counterClock.advanceMs(8500);

  let logAccepted = 0;
  let counterAccepted = 0;

  for (let i = 0; i < 8; i += 1) {
    if (exactLog.consume(1).allowed) logAccepted += 1;
    if (approxCounter.consume(1).allowed) counterAccepted += 1;
  }

  // Advance 2500ms into window 2 (t = 111.0s -> 1000ms into [110s, 120s])
  logClock.advanceMs(2500);
  counterClock.advanceMs(2500);

  // Send 5 more requests; exact log still sees all 8 from t = 108.5s (window [101s, 111s])
  for (let i = 0; i < 5; i += 1) {
    if (exactLog.consume(1).allowed) logAccepted += 1;
    if (approxCounter.consume(1).allowed) counterAccepted += 1;
  }

  return { logAccepted, counterAccepted };
}

function main() {
  const iterations = 100_000;

  const tbClock = createClock();
  const tb = new TokenBucket({
    capacity: 1_000_000,
    refillRate: 1_000_000,
    clock: tbClock.now,
  });
  const tbMem = measureHeapDeltaMb(() =>
    benchmarkThroughput(iterations, (i) => {
      if (i % 100 === 0) tbClock.advanceMs(1);
      return tb.consume(1);
    }),
  );

  const lbClock = createClock();
  const lb = new LeakyBucket({
    capacity: 1_000_000,
    leakRate: 1_000_000,
    clock: lbClock.now,
  });
  const lbMem = measureHeapDeltaMb(() =>
    benchmarkThroughput(iterations, (i) => {
      if (i % 100 === 0) lbClock.advanceMs(1);
      return lb.enqueue(1, null);
    }),
  );

  const logClock = createClock();
  const swLog = new SlidingWindowLog({
    limit: 1_000_000,
    windowMs: 60_000,
    clock: logClock.now,
  });
  const logMem = measureHeapDeltaMb(() =>
    benchmarkThroughput(iterations, (i) => {
      if (i % 500 === 0) logClock.advanceMs(1);
      return swLog.consume(1);
    }),
  );

  const cntClock = createClock();
  const swCounter = new SlidingWindowCounter({
    limit: 1_000_000,
    windowMs: 60_000,
    clock: cntClock.now,
  });
  const cntMem = measureHeapDeltaMb(() =>
    benchmarkThroughput(iterations, (i) => {
      if (i % 500 === 0) cntClock.advanceMs(1);
      return swCounter.consume(1);
    }),
  );

  const accuracy = runAccuracyComparison();

  console.table([
    { algorithm: "TokenBucket", ...tbMem.result, heapDeltaMb: tbMem.deltaMb },
    { algorithm: "LeakyBucket", ...lbMem.result, heapDeltaMb: lbMem.deltaMb },
    {
      algorithm: "SlidingWindowLog",
      ...logMem.result,
      heapDeltaMb: logMem.deltaMb,
    },
    {
      algorithm: "SlidingWindowCounter",
      ...cntMem.result,
      heapDeltaMb: cntMem.deltaMb,
    },
  ]);

  console.log(
    "Boundary burst accuracy check (limit=10, window=10s):",
    accuracy,
  );
}

main();
