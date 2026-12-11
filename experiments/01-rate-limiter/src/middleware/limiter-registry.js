import { TokenBucketStore } from "../algorithms/token-bucket.js";
import { LeakyBucketStore } from "../algorithms/leaky-bucket.js";
import {
  SlidingWindowLog,
  SlidingWindowCounter,
} from "../algorithms/sliding-window.js";

class KeyedWindowStore {
  constructor(FactoryClass, { limit, windowMs, clock }) {
    this.FactoryClass = FactoryClass;
    this.limit = limit;
    this.windowMs = windowMs;
    this.clock = clock;
    this.windows = new Map();
  }

  _getOrCreate(key) {
    let instance = this.windows.get(key);
    if (!instance) {
      instance = new this.FactoryClass({
        limit: this.limit,
        windowMs: this.windowMs,
        clock: this.clock,
      });
      this.windows.set(key, instance);
    }
    return instance;
  }

  consume(key, cost = 1) {
    const res = this._getOrCreate(key).consume(cost);
    return {
      allowed: res.allowed,
      remaining: res.remaining,
      limit: this.limit,
      retryAfterSeconds: res.retryAfterSeconds,
      waitSeconds: 0,
      reason: res.reason ?? null,
    };
  }

  peek(key) {
    const state = this._getOrCreate(key).peek();
    return {
      remaining: state.remaining,
      limit: this.limit,
      resetWindowMs: this.windowMs,
      raw: state,
    };
  }

  get size() {
    return this.windows.size;
  }
}

export function createLimiterRegistry({
  capacity = 10,
  refillRate = 2,
  windowMs = 5000,
  clock = () => Date.now(),
} = {}) {
  const tokenStore = new TokenBucketStore({ capacity, refillRate, clock });
  const leakyStore = new LeakyBucketStore({
    capacity,
    leakRate: refillRate,
    clock,
  });
  const logStore = new KeyedWindowStore(SlidingWindowLog, {
    limit: capacity,
    windowMs,
    clock,
  });
  const counterStore = new KeyedWindowStore(SlidingWindowCounter, {
    limit: capacity,
    windowMs,
    clock,
  });

  const adapters = {
    "token-bucket": {
      consume(key, cost) {
        const res = tokenStore.consume(key, cost);
        return {
          allowed: res.allowed,
          remaining: res.remaining,
          limit: capacity,
          retryAfterSeconds: res.retryAfterSeconds,
          waitSeconds: 0,
          reason: res.reason ?? null,
        };
      },
      peek(key) {
        const state = tokenStore.peek(key);
        const missing = Math.max(0, state.capacity - state.tokens);
        return {
          remaining: state.tokens,
          limit: state.capacity,
          resetWindowMs: Math.ceil((missing / state.refillRate) * 1000),
          raw: state,
        };
      },
      size: () => tokenStore.size,
    },

    "leaky-bucket": {
      consume(key, cost) {
        const res = leakyStore.enqueue(key, cost);
        const remaining = Math.max(0, capacity - res.queuedUnits);
        return {
          allowed: res.accepted,
          remaining,
          limit: capacity,
          retryAfterSeconds: res.retryAfterSeconds,
          waitSeconds: res.estimatedWaitSeconds,
          reason: res.reason ?? null,
        };
      },
      peek(key) {
        const state = leakyStore.peek(key);
        return {
          remaining: state.availableCapacity,
          limit: state.capacity,
          resetWindowMs: Math.ceil(state.estimatedDrainSeconds * 1000),
          raw: state,
        };
      },
      size: () => leakyStore.size,
    },

    "sliding-window-log": {
      consume: (key, cost) => logStore.consume(key, cost),
      peek: (key) => logStore.peek(key),
      size: () => logStore.size,
    },

    "sliding-window-counter": {
      consume: (key, cost) => counterStore.consume(key, cost),
      peek: (key) => counterStore.peek(key),
      size: () => counterStore.size,
    },
  };

  return {
    supportedAlgorithms: Object.keys(adapters),
    get(algorithm = "token-bucket") {
      return adapters[algorithm] ?? null;
    },
  };
}
