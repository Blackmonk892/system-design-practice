import { describe, expect, it } from "vitest";
import {
  SlidingWindowLog,
  SlidingWindowCounter,
} from "../../src/algorithms/sliding-window.js";

function createTestClock(initialMs = 600_000) {
  let currentMs = initialMs;
  return {
    now: () => currentMs,
    advanceMs: (deltaMs) => {
      currentMs += deltaMs;
    },
  };
}

describe("SlidingWindowLog (exact)", () => {
  it("enforces rolling limit and expires old entries cleanly", () => {
    const clock = createTestClock(100_000);
    const limiter = new SlidingWindowLog({
      limit: 3,
      windowMs: 10_000,
      clock: clock.now,
    });

    expect(limiter.consume().allowed).toBe(true); // t = 100s
    clock.advanceMs(2000);
    expect(limiter.consume().allowed).toBe(true); // t = 102s
    clock.advanceMs(2000);
    expect(limiter.consume().allowed).toBe(true); // t = 104s

    // At t = 104s, window is (94s, 104s] -> 3 entries active -> 4th rejected
    const denied = limiter.consume();
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterSeconds).toBe(6); // earliest entry at 100s expires at 110s -> 6s wait

    // Advance to t = 110_001ms -> 100s entry is outside [100_001, 110_001]
    clock.advanceMs(6001);
    const allowed = limiter.consume();
    expect(allowed.allowed).toBe(true);
    expect(allowed.remaining).toBe(0);
  });

  it("supports weighted request costs in exact window", () => {
    const clock = createTestClock(50_000);
    const limiter = new SlidingWindowLog({
      limit: 5,
      windowMs: 5000,
      clock: clock.now,
    });

    expect(limiter.consume(3).allowed).toBe(true);
    expect(limiter.consume(3).allowed).toBe(false); // 3 + 3 > 5
    expect(limiter.consume(2).allowed).toBe(true); // 3 + 2 <= 5
    expect(limiter.peek().remaining).toBe(0);
  });

  it("validates invalid constructor and consume arguments", () => {
    expect(() => new SlidingWindowLog({ limit: 0, windowMs: 1000 })).toThrow(
      RangeError,
    );
    expect(() => new SlidingWindowLog({ limit: 5, windowMs: 1.5 })).toThrow(
      RangeError,
    );
    const limiter = new SlidingWindowLog({ limit: 5, windowMs: 1000 });
    expect(() => limiter.consume(0)).toThrow(RangeError);
  });
});

describe("SlidingWindowCounter (approximate)", () => {
  it("weights previous window by remaining overlap fraction", () => {
    const clock = createTestClock(60_000); // exact start of 60s window
    const limiter = new SlidingWindowCounter({
      limit: 10,
      windowMs: 60_000,
      clock: clock.now,
    });

    // Put 8 units in window [60s, 120s); after 8 advances of 1000ms, clock is at 68s
    for (let i = 0; i < 8; i += 1) {
      expect(limiter.consume(1).allowed).toBe(true);
      clock.advanceMs(1000);
    }

    // Move from 68s to 135s (+67_000ms) -> 15s into new window [120s, 180s).
    // currWeight = 15/60 = 0.25 -> prevWeight = 0.75.
    // Estimated load from previous window = 8 * 0.75 = 6.0.
    clock.advanceMs(67_000);
    const peek = limiter.peek();
    expect(peek.estimatedUnits).toBeCloseTo(6, 5);
    expect(peek.remaining).toBeCloseTo(4, 5);

    // 4 units fit (6 + 4 = 10), 5th exceeds limit
    expect(limiter.consume(4).allowed).toBe(true);
    expect(limiter.consume(1).allowed).toBe(false);
  });

  it("resets previous contribution to 0 when skipping an entire window", () => {
    const clock = createTestClock(60_000);
    const limiter = new SlidingWindowCounter({
      limit: 5,
      windowMs: 10_000,
      clock: clock.now,
    });

    expect(limiter.consume(5).allowed).toBe(true);

    // Jump 25s ahead -> past the next window
    clock.advanceMs(25_000);
    const res = limiter.consume(5);
    expect(res.allowed).toBe(true);
    expect(res.remaining).toBe(0);
  });
});
