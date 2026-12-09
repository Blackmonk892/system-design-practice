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

/**
 * Queue-based Leaky Bucket (in-memory, single-process).
 * Admits items up to `capacity` (measured in cost units) and leaks/processes
 * queued work steadily at `leakRate` units per second.
 *
 * Limitations:
 * - Process-local memory only; queued items are lost on crash or restart.
 * - Not shared across multiple Node.js instances.
 */
export class LeakyBucket {
  constructor({ capacity, leakRate, clock = () => Date.now() }) {
    assertPositiveFiniteNumber(capacity, "capacity");
    assertPositiveFiniteNumber(leakRate, "leakRate");
    assertClock(clock);

    this.capacity = capacity; // max queued units
    this.leakRate = leakRate; // units leaked per second
    this.clock = clock;

    this.queue = []; // FIFO items: { id, cost, enqueuedAtMs, remainingCost, payload }
    this.queuedUnits = 0;
    this.lastLeakMs = this._readNowMs();
    this._seq = 0;
  }

  _readNowMs() {
    const nowMs = this.clock();
    if (typeof nowMs !== "number" || !Number.isFinite(nowMs)) {
      throw new RangeError(`clock returned invalid timestamp: ${nowMs}`);
    }
    return nowMs;
  }

  /**
   * Advances queue leakage up to `nowMs` and returns newly leaked/completed items.
   */
  _leakUpTo(nowMs) {
    if (nowMs <= this.lastLeakMs) {
      return [];
    }

    const elapsedSeconds = (nowMs - this.lastLeakMs) / 1000;
    let availableLeakBudget = elapsedSeconds * this.leakRate;
    this.lastLeakMs = nowMs;

    const leaked = [];

    while (this.queue.length > 0 && availableLeakBudget + EPSILON > 0) {
      const head = this.queue[0];

      if (availableLeakBudget + EPSILON >= head.remainingCost) {
        const consumed = head.remainingCost;
        availableLeakBudget = Math.max(0, availableLeakBudget - consumed);
        this.queuedUnits = Math.max(0, this.queuedUnits - consumed);
        this.queue.shift();
        leaked.push({
          id: head.id,
          cost: head.cost,
          enqueuedAtMs: head.enqueuedAtMs,
          completedAtMs: nowMs,
          payload: head.payload,
        });
      } else {
        head.remainingCost -= availableLeakBudget;
        this.queuedUnits = Math.max(0, this.queuedUnits - availableLeakBudget);
        availableLeakBudget = 0;
      }
    }

    if (this.queue.length === 0) {
      this.queuedUnits = 0;
    } else if (this.queuedUnits <= EPSILON) {
      this.queuedUnits = 0;
    }

    return leaked;
  }

  /**
   * Explicitly leaks elapsed work and returns completed items.
   */
  drain() {
    const nowMs = this._readNowMs();
    return this._leakUpTo(nowMs);
  }

  /**
   * Inspects queue state after advancing elapsed leakage.
   */
  peek() {
    const nowMs = this._readNowMs();
    this._leakUpTo(nowMs);
    const availableCapacity = Math.max(0, this.capacity - this.queuedUnits);
    const estimatedDrainSeconds = this.queuedUnits / this.leakRate;

    return {
      queueLength: this.queue.length,
      queuedUnits: this.queuedUnits,
      capacity: this.capacity,
      availableCapacity,
      leakRate: this.leakRate,
      estimatedDrainSeconds,
      lastLeakMs: this.lastLeakMs,
    };
  }

  /**
   * Enqueues work of `cost` units if room exists in the bucket.
   * Rejects immediately with backpressure info if full.
   */
  enqueue(cost = 1, payload = null) {
    assertPositiveFiniteNumber(cost, "cost");

    const nowMs = this._readNowMs();
    this._leakUpTo(nowMs);

    if (cost > this.capacity + EPSILON) {
      const deficit = cost - Math.max(0, this.capacity - this.queuedUnits);
      return {
        accepted: false,
        reason: "cost_exceeds_capacity",
        queuedUnits: this.queuedUnits,
        queueLength: this.queue.length,
        estimatedWaitSeconds: this.queuedUnits / this.leakRate,
        retryAfterSeconds: Math.max(1, Math.ceil(deficit / this.leakRate)),
      };
    }

    if (this.queuedUnits + cost > this.capacity + EPSILON) {
      const deficit = Math.max(0, this.queuedUnits + cost - this.capacity);
      return {
        accepted: false,
        reason: "queue_overflow",
        queuedUnits: this.queuedUnits,
        queueLength: this.queue.length,
        estimatedWaitSeconds: this.queuedUnits / this.leakRate,
        retryAfterSeconds: Math.max(1, Math.ceil(deficit / this.leakRate)),
      };
    }

    const estimatedWaitSeconds = this.queuedUnits / this.leakRate;
    this._seq += 1;

    const item = {
      id: this._seq,
      cost,
      enqueuedAtMs: nowMs,
      remainingCost: cost,
      payload,
    };

    this.queue.push(item);
    this.queuedUnits += cost;

    return {
      accepted: true,
      id: item.id,
      queuedUnits: this.queuedUnits,
      queueLength: this.queue.length,
      estimatedWaitSeconds,
      retryAfterSeconds: 0,
    };
  }
}

/**
 * Per-key in-memory LeakyBucket registry.
 * Process-local only; no cross-instance state or crash durability.
 */
export class LeakyBucketStore {
  constructor({ capacity, leakRate, clock = () => Date.now() }) {
    assertPositiveFiniteNumber(capacity, "capacity");
    assertPositiveFiniteNumber(leakRate, "leakRate");
    assertClock(clock);

    this.capacity = capacity;
    this.leakRate = leakRate;
    this.clock = clock;
    this.buckets = new Map();
  }

  _getOrCreate(key) {
    if (typeof key !== "string" || key.trim().length === 0) {
      throw new TypeError("key must be a non-empty string");
    }

    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = new LeakyBucket({
        capacity: this.capacity,
        leakRate: this.leakRate,
        clock: this.clock,
      });
      this.buckets.set(key, bucket);
    }
    return bucket;
  }

  enqueue(key, cost = 1, payload = null) {
    return this._getOrCreate(key).enqueue(cost, payload);
  }

  drain(key) {
    return this._getOrCreate(key).drain();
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
