import { describe, expect, it } from "vitest";
import {
  TokenBucket,
  TokenBucketStore,
} from "../../src/algorithms/token-bucket.js";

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

describe("TokenBucket", () => {
  it("allows burst up to capacity and returns retryAfterSeconds when empty", () => {
    const clock = createTestClock();
    const bucket = new TokenBucket({
      capacity: 3,
      refillRate: 1,
      clock: clock.now,
    });

    expect(bucket.consume().allowed).toBe(true);
    expect(bucket.consume().allowed).toBe(true);
    expect(bucket.consume().allowed).toBe(true);

    const fourth = bucket.consume();
    expect(fourth.allowed).toBe(false);
    expect(fourth.remaining).toBe(0);
    expect(fourth.retryAfterSeconds).toBe(1);
  });

  it("refills proportionally over elapsed time and caps at capacity", () => {
    const clock = createTestClock();
    const bucket = new TokenBucket({
      capacity: 10,
      refillRate: 2,
      clock: clock.now,
    });

    bucket.consume(8); // 2 tokens left
    clock.advanceMs(2500); // 2.5s * 2 tokens/s = +5 tokens -> 7 tokens

    const res = bucket.consume(5);
    expect(res.allowed).toBe(true);
    expect(res.remaining).toBe(2);

    clock.advanceMs(120_000); // long idle period must not exceed capacity 10
    expect(bucket.peek().tokens).toBe(10);
  });

  it("handles weighted costs and calculates retryAfterSeconds from deficit", () => {
    const clock = createTestClock();
    const bucket = new TokenBucket({
      capacity: 10,
      refillRate: 2,
      initialTokens: 1,
      clock: clock.now,
    });

    // Needs 4, has 1 -> deficit 3 -> 1.5s -> ceil = 2s
    const denied = bucket.consume(4);
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterSeconds).toBe(2);

    clock.advanceMs(1500); // +3 tokens -> 4 total
    const allowed = bucket.consume(4);
    expect(allowed.allowed).toBe(true);
    expect(allowed.remaining).toBe(0);
  });

  it("rejects requests whose cost exceeds bucket capacity", () => {
    const clock = createTestClock();
    const bucket = new TokenBucket({
      capacity: 5,
      refillRate: 2,
      clock: clock.now,
    });

    const res = bucket.consume(6);
    expect(res.allowed).toBe(false);
    expect(res.reason).toBe("cost_exceeds_capacity");
  });

  it("ignores backwards clock jumps instead of losing or gaining tokens erroneously", () => {
    const clock = createTestClock(20_000);
    const bucket = new TokenBucket({
      capacity: 5,
      refillRate: 1,
      initialTokens: 3,
      clock: clock.now,
    });

    clock.setMs(5_000);
    const res = bucket.consume(1);
    expect(res.allowed).toBe(true);
    expect(res.remaining).toBe(2);
  });

  it("validates invalid arguments", () => {
    expect(() => new TokenBucket({ capacity: 0, refillRate: 1 })).toThrow(
      RangeError,
    );
    expect(() => new TokenBucket({ capacity: 5, refillRate: 0 })).toThrow(
      RangeError,
    );
    const bucket = new TokenBucket({ capacity: 5, refillRate: 1 });
    expect(() => bucket.consume(0)).toThrow(RangeError);
    expect(() => bucket.consume(-2)).toThrow(RangeError);
  });

  it("keeps buckets isolated per key in TokenBucketStore", () => {
    const clock = createTestClock();
    const store = new TokenBucketStore({
      capacity: 1,
      refillRate: 1,
      clock: clock.now,
    });

    expect(store.consume("user:1").allowed).toBe(true);
    expect(store.consume("user:1").allowed).toBe(false);
    expect(store.consume("user:2").allowed).toBe(true);
    expect(store.size).toBe(2);
  });
});
