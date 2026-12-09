const EPSILON = 1e-9;

function assertPositiveFiniteNumber(value, fieldName) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(
      `${fieldName} must be a positive finite number, got: ${value}`,
    );
  }
}

function assertClock(clock) {
  if (typeof clock !== "function") {
    throw new TypeError("clock must be a function returning milliseconds");
  }
}

export class TokenBucket {
  constructor({
    capacity,
    refillRate,
    initialTokens = capacity,
    clock = () => Date.now(),
  }) {
    assertPositiveFiniteNumber(capacity, "capacity");
    assertPositiveFiniteNumber(refillRate, "refillRate");
    assertClock(clock);

    if (
      typeof initialTokens !== "number" ||
      !Number.isFinite(initialTokens) ||
      initialTokens < 0 ||
      initialTokens > capacity + EPSILON
    ) {
      throw new RangeError(
        `initialTokens must be between 0 and capacity (${capacity}), got: ${initialTokens}`,
      );
    }

    this.capacity = capacity;
    this.refillRate = refillRate;
    this.clock = clock;
    this.tokens = Math.min(capacity, initialTokens);
    this.lastRefillMs = this._readNowMs();
  }

  _readNowMs() {
    const nowMs = this.clock();

    if (typeof nowMs !== "number" || !Number.isFinite(nowMs)) {
      throw new RangeError(`clock returned invalid timestamp: ${nowMs}`);
    }

    return nowMs;
  }

  _refill(nowMs) {
    if (nowMs <= this.lastRefillMs) {
      return;
    }

    const elapsedSeconds = (nowMs - this.lastRefillMs) / 1000;
    const addedTokens = elapsedSeconds * this.refillRate;
    this.tokens = Math.min(this.capacity, this.tokens + addedTokens);

    if (Math.abs(this.capacity - this.tokens) <= EPSILON) {
      this.tokens = this.capacity;
    }

    this.lastRefillMs = nowMs;
  }

  peek() {
    const nowMs = this._readNowMs();
    this._refill(nowMs);

    return {
      tokens: this.tokens,
      capacity: this.capacity,
      refillRate: this.refillRate,
      lastRefillMs: this.lastRefillMs,
    };
  }

  consume(cost = 1) {
    assertPositiveFiniteNumber(cost, "cost");
    const nowMs = this._readNowMs();
    this._refill(nowMs);

    if (cost > this.capacity + EPSILON) {
      const deficit = Math.max(0, cost - this.tokens);
      return {
        allowed: false,
        remaining: this.tokens,
        retryAfterSeconds: Math.max(1, Math.ceil(deficit / this.refillRate)),
        reason: "cost_exceeds_capacity",
      };
    }

    if (this.tokens + EPSILON >= cost) {
      this.tokens = Math.max(0, this.tokens - cost);

      if (this.tokens <= EPSILON) {
        this.tokens = 0;
      }

      return {
        allowed: true,
        remaining: this.tokens,
        retryAfterSeconds: 0,
      };
    }

    const deficit = Math.max(0, cost - this.tokens);

    return {
      allowed: false,
      remaining: this.tokens,
      retryAfterSeconds: Math.max(1, Math.ceil(deficit / this.refillRate)),
      reason: "insufficient_tokens",
    };
  }
}

export class TokenBucketStore {
  constructor({ capacity, refillRate, clock = () => Date.now() }) {
    assertPositiveFiniteNumber(capacity, "capacity");
    assertPositiveFiniteNumber(refillRate, "refillRate");
    assertClock(clock);

    this.capacity = capacity;
    this.refillRate = refillRate;
    this.clock = clock;
    this.buckets = new Map();
  }

  _getOrCreate(key) {
    if (typeof key !== "string" || key.trim().length === 0) {
      throw new TypeError("key must be a non-empty string");
    }

    let bucket = this.buckets.get(key);

    if (!bucket) {
      bucket = new TokenBucket({
        capacity: this.capacity,
        refillRate: this.refillRate,
        clock: this.clock,
      });

      this.buckets.set(key, bucket);
    }

    return bucket;
  }

  consume(key, cost = 1) {
    return this._getOrCreate(key).consume(cost);
  }

  peek(key) {
    return this._getOrCreate(key).peek();
  }

  delete(key) {
    return this.buckets.delete(key);
  }

  get size() {
    return this.buckets.size;
  }
}
