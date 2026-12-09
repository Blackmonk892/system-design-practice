function assertPositiveFiniteNumber(value, fieldName) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(
      `${fieldName} must be a positive finite number, got: ${value}`,
    );
  }
}

function assertPositiveInteger(value, fieldName) {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new RangeError(
      `${fieldName} must be a positive integer, got: ${value}`,
    );
  }
}

function assertClock(clock) {
  if (typeof clock !== "function") {
    throw new TypeError("clock must be a function returning milliseconds");
  }
}

/**
 * Exact Sliding Window Log rate limiter.
 * Stores individual { timestampMs, cost } entries within [nowMs - windowMs, nowMs].
 * Exact rolling accuracy, but memory scales with request count in the active window.
 */
export class SlidingWindowLog {
  constructor({ limit, windowMs, clock = () => Date.now() }) {
    assertPositiveFiniteNumber(limit, "limit");
    assertPositiveInteger(windowMs, "windowMs");
    assertClock(clock);

    this.limit = limit;
    this.windowMs = windowMs;
    this.clock = clock;
    this.entries = []; // { timestampMs, cost }
    this.activeUnits = 0;
  }

  _readNowMs() {
    const nowMs = this.clock();
    if (typeof nowMs !== "number" || !Number.isFinite(nowMs)) {
      throw new RangeError(`clock returned invalid timestamp: ${nowMs}`);
    }
    return nowMs;
  }

  _prune(nowMs) {
    const cutoffMs = nowMs - this.windowMs;
    while (this.entries.length > 0 && this.entries[0].timestampMs <= cutoffMs) {
      const expired = this.entries.shift();
      this.activeUnits = Math.max(0, this.activeUnits - expired.cost);
    }
    if (this.entries.length === 0) {
      this.activeUnits = 0;
    }
  }

  _computeRetryAfterSeconds(nowMs, requiredFreeUnits) {
    if (requiredFreeUnits <= 0 || this.entries.length === 0) {
      return 1;
    }

    // Find earliest point in time where enough historical cost expires out of the window
    let freed = 0;
    for (const entry of this.entries) {
      freed += entry.cost;
      if (freed >= requiredFreeUnits) {
        const earliestAvailableMs = entry.timestampMs + this.windowMs;
        const waitMs = Math.max(1, earliestAvailableMs - nowMs);
        return Math.max(1, Math.ceil(waitMs / 1000));
      }
    }

    return Math.max(1, Math.ceil(this.windowMs / 1000));
  }

  peek() {
    const nowMs = this._readNowMs();
    this._prune(nowMs);
    return {
      activeUnits: this.activeUnits,
      remaining: Math.max(0, this.limit - this.activeUnits),
      limit: this.limit,
      windowMs: this.windowMs,
      entryCount: this.entries.length,
    };
  }

  consume(cost = 1) {
    assertPositiveFiniteNumber(cost, "cost");

    const nowMs = this._readNowMs();
    this._prune(nowMs);

    if (cost > this.limit) {
      return {
        allowed: false,
        remaining: Math.max(0, this.limit - this.activeUnits),
        retryAfterSeconds: Math.max(1, Math.ceil(this.windowMs / 1000)),
        reason: "cost_exceeds_limit",
      };
    }

    if (this.activeUnits + cost <= this.limit) {
      this.entries.push({ timestampMs: nowMs, cost });
      this.activeUnits += cost;

      return {
        allowed: true,
        remaining: Math.max(0, this.limit - this.activeUnits),
        retryAfterSeconds: 0,
      };
    }

    const requiredFreeUnits = this.activeUnits + cost - this.limit;
    return {
      allowed: false,
      remaining: Math.max(0, this.limit - this.activeUnits),
      retryAfterSeconds: this._computeRetryAfterSeconds(
        nowMs,
        requiredFreeUnits,
      ),
      reason: "limit_exceeded",
    };
  }
}

/**
 * Approximate Sliding Window Counter rate limiter.
 * Estimates rolling load using previous and current fixed window buckets weighted
 * by window overlap. Constant O(1) memory per key, approximate under uneven bursts.
 */
export class SlidingWindowCounter {
  constructor({ limit, windowMs, clock = () => Date.now() }) {
    assertPositiveFiniteNumber(limit, "limit");
    assertPositiveInteger(windowMs, "windowMs");
    assertClock(clock);

    this.limit = limit;
    this.windowMs = windowMs;
    this.clock = clock;

    this.prevWindowStartMs = null;
    this.prevUnits = 0;
    this.currWindowStartMs = null;
    this.currUnits = 0;
  }

  _readNowMs() {
    const nowMs = this.clock();
    if (typeof nowMs !== "number" || !Number.isFinite(nowMs)) {
      throw new RangeError(`clock returned invalid timestamp: ${nowMs}`);
    }
    return nowMs;
  }

  _syncWindows(nowMs) {
    const windowStartMs = Math.floor(nowMs / this.windowMs) * this.windowMs;

    if (this.currWindowStartMs === null) {
      this.currWindowStartMs = windowStartMs;
      this.currUnits = 0;
      this.prevWindowStartMs = windowStartMs - this.windowMs;
      this.prevUnits = 0;
      return;
    }

    if (windowStartMs === this.currWindowStartMs) {
      return;
    }

    if (windowStartMs > this.currWindowStartMs) {
      const skippedWindows = Math.floor(
        (windowStartMs - this.currWindowStartMs) / this.windowMs,
      );
      if (skippedWindows === 1) {
        this.prevWindowStartMs = this.currWindowStartMs;
        this.prevUnits = this.currUnits;
      } else {
        // Jumped past an entire window -> previous window has 0 active overlap
        this.prevWindowStartMs = windowStartMs - this.windowMs;
        this.prevUnits = 0;
      }
      this.currWindowStartMs = windowStartMs;
      this.currUnits = 0;
    }
  }

  _estimateAt(nowMs) {
    this._syncWindows(nowMs);
    const elapsedInCurrMs = Math.max(0, nowMs - this.currWindowStartMs);
    const currWeight = Math.min(1, elapsedInCurrMs / this.windowMs);
    const prevWeight = Math.max(0, 1 - currWeight);
    const estimatedUnits = this.prevUnits * prevWeight + this.currUnits;

    return {
      estimatedUnits,
      prevWeight,
      currWeight,
      prevUnits: this.prevUnits,
      currUnits: this.currUnits,
    };
  }

  peek() {
    const nowMs = this._readNowMs();
    const { estimatedUnits, prevUnits, currUnits } = this._estimateAt(nowMs);
    return {
      estimatedUnits,
      remaining: Math.max(0, this.limit - estimatedUnits),
      prevUnits,
      currUnits,
      limit: this.limit,
      windowMs: this.windowMs,
    };
  }

  consume(cost = 1) {
    assertPositiveFiniteNumber(cost, "cost");

    const nowMs = this._readNowMs();
    const { estimatedUnits, prevWeight } = this._estimateAt(nowMs);

    if (cost > this.limit) {
      return {
        allowed: false,
        estimatedUnits,
        remaining: Math.max(0, this.limit - estimatedUnits),
        retryAfterSeconds: Math.max(1, Math.ceil(this.windowMs / 1000)),
        reason: "cost_exceeds_limit",
      };
    }

    if (estimatedUnits + cost <= this.limit) {
      this.currUnits += cost;
      const nextEstimate = estimatedUnits + cost;

      return {
        allowed: true,
        estimatedUnits: nextEstimate,
        remaining: Math.max(0, this.limit - nextEstimate),
        retryAfterSeconds: 0,
      };
    }

    // Approximate time until enough time elapses in current window to reduce weighted load
    const remainingInWindowMs = Math.max(
      1000,
      this.currWindowStartMs + this.windowMs - nowMs,
    );
    const retryAfterSeconds =
      prevWeight > 0
        ? Math.max(1, Math.ceil(remainingInWindowMs / 1000))
        : Math.max(1, Math.ceil(this.windowMs / 1000));

    return {
      allowed: false,
      estimatedUnits,
      remaining: Math.max(0, this.limit - estimatedUnits),
      retryAfterSeconds,
      reason: "limit_exceeded",
    };
  }
}
