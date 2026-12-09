import { describe, expect, it } from "vitest";
import {
  LeakyBucket,
  LeakyBucketStore,
} from "../../src/algorithms/leaky-bucket.js";

function createTestClock(initialMs = 1_700_000_000_000) {
  let currentMs = initialMs;
  return {
    now: () => currentMs,
    advanceMs: (deltaMs) => {
      currentMs += deltaMs;
    },
    setMs: (nextMs) => {
      currentMs = nextMs;
    },
  };
}

describe("LeakyBucket (queue-based)", () => {
  it("enqueues up to capacity, rejects overflow, and estimates wait time", () => {
    const clock = createTestClock();
    const bucket = new LeakyBucket({
      capacity: 4,
      leakRate: 2, // 2 units/sec
      clock: clock.now,
    });

    const first = bucket.enqueue(2, { job: "a" });
    expect(first.accepted).toBe(true);
    expect(first.queuedUnits).toBe(2);
    expect(first.estimatedWaitSeconds).toBe(0);

    const second = bucket.enqueue(2, { job: "b" });
    expect(second.accepted).toBe(true);
    expect(second.queuedUnits).toBe(4);
    expect(second.estimatedWaitSeconds).toBe(1); // 2 units ahead / 2 per sec = 1s

    const overflow = bucket.enqueue(1, { job: "c" });
    expect(overflow.accepted).toBe(false);
    expect(overflow.reason).toBe("queue_overflow");
    expect(overflow.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  });

  it("leaks queued items at a controlled rate and frees capacity for new requests", () => {
    const clock = createTestClock();
    const bucket = new LeakyBucket({
      capacity: 5,
      leakRate: 2, // 2 units/sec
      clock: clock.now,
    });

    bucket.enqueue(2, "task-1");
    bucket.enqueue(2, "task-2");
    bucket.enqueue(1, "task-3"); // total 5 queued units

    // Advance 1000ms -> 2 units leaked -> task-1 (cost 2) completes
    clock.advanceMs(1000);
    const leaked = bucket.drain();
    expect(leaked).toHaveLength(1);
    expect(leaked[0].payload).toBe("task-1");

    const state = bucket.peek();
    expect(state.queuedUnits).toBe(3);
    expect(state.availableCapacity).toBe(2);

    // Room for 2 more units is now available
    const next = bucket.enqueue(2, "task-4");
    expect(next.accepted).toBe(true);
    expect(next.queuedUnits).toBe(5);
  });

  it("handles partial item drain when elapsed time only covers part of head cost", () => {
    const clock = createTestClock();
    const bucket = new LeakyBucket({
      capacity: 5,
      leakRate: 2, // 2 units/sec
      clock: clock.now,
    });

    bucket.enqueue(3, "heavy-task");

    // 500ms -> 1 unit leaked -> 2 units remaining on heavy-task
    clock.advanceMs(500);
    const partialDrain = bucket.drain();
    expect(partialDrain).toHaveLength(0);
    expect(bucket.peek().queuedUnits).toBe(2);

    // Another 1000ms -> 2 more units leaked -> heavy-task completes
    clock.advanceMs(1000);
    const completed = bucket.drain();
    expect(completed).toHaveLength(1);
    expect(completed[0].payload).toBe("heavy-task");
    expect(bucket.peek().queuedUnits).toBe(0);
  });

  it("ignores backwards clock jumps safely", () => {
    const clock = createTestClock(50_000);
    const bucket = new LeakyBucket({
      capacity: 3,
      leakRate: 1,
      clock: clock.now,
    });

    bucket.enqueue(2, "item-1");
    clock.setMs(10_000);
    expect(bucket.peek().queuedUnits).toBe(2);
  });

  it("validates invalid arguments and isolates keys in LeakyBucketStore", () => {
    expect(() => new LeakyBucket({ capacity: 0, leakRate: 1 })).toThrow(
      RangeError,
    );
    expect(() => new LeakyBucket({ capacity: 3, leakRate: -1 })).toThrow(
      RangeError,
    );

    const clock = createTestClock();
    const store = new LeakyBucketStore({
      capacity: 1,
      leakRate: 1,
      clock: clock.now,
    });
    expect(store.enqueue("k1").accepted).toBe(true);
    expect(store.enqueue("k1").accepted).toBe(false);
    expect(store.enqueue("k2").accepted).toBe(true);
    expect(store.size).toBe(2);
  });
});
