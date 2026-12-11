import { randomUUID } from "node:crypto";
import {
  TOKEN_BUCKET_LUA,
  SLIDING_WINDOW_LOG_LUA,
  SLIDING_WINDOW_COUNTER_LUA,
} from "./lua-scripts.js";

export function createRedisLimiterRegistry({
  redisClient,
  keyPrefix = "rl:v1",
  capacity = 10,
  refillRate = 2,
  windowMs = 5000,
}) {
  if (!redisClient) {
    throw new TypeError("redisClient is required for Redis limiter registry");
  }

  function formatKey(algo, identityKey) {
    return `${keyPrefix}:${algo}:${identityKey}`;
  }

  const adapters = {
    "token-bucket": {
      async consume(key, cost = 1) {
        const redisKey = formatKey("tb", key);
        const [allowed, remStr, retryAfter, reason] = await redisClient.eval(
          TOKEN_BUCKET_LUA,
          1,
          redisKey,
          capacity,
          refillRate,
          cost,
        );
        const remaining = Number(remStr);
        const missing = Math.max(0, capacity - remaining);
        return {
          allowed: Number(allowed) === 1,
          remaining,
          limit: capacity,
          retryAfterSeconds: Number(retryAfter),
          waitSeconds: 0,
          resetWindowMs: Math.ceil((missing / refillRate) * 1000),
          reason: reason || null,
        };
      },
      async peek(key) {
        const redisKey = formatKey("tb", key);
        const [tokensStr, lastRefillStr] = await redisClient.hmget(
          redisKey,
          "tokens",
          "last_refill_ms",
        );
        const tokens = tokensStr === null ? capacity : Number(tokensStr);
        const missing = Math.max(0, capacity - tokens);
        return {
          remaining: tokens,
          limit: capacity,
          resetWindowMs: Math.ceil((missing / refillRate) * 1000),
          raw: {
            tokens,
            capacity,
            refillRate,
            lastRefillMs: lastRefillStr ? Number(lastRefillStr) : null,
          },
        };
      },
    },

    "sliding-window-log": {
      async consume(key, cost = 1) {
        const redisKey = formatKey("swl", key);
        const [allowed, remStr, retryAfter, reason] = await redisClient.eval(
          SLIDING_WINDOW_LOG_LUA,
          1,
          redisKey,
          capacity,
          windowMs,
          cost,
          randomUUID(),
        );
        return {
          allowed: Number(allowed) === 1,
          remaining: Number(remStr),
          limit: capacity,
          retryAfterSeconds: Number(retryAfter),
          waitSeconds: 0,
          resetWindowMs: windowMs,
          reason: reason || null,
        };
      },
      async peek(key) {
        const redisKey = formatKey("swl", key);
        const count = await redisClient.zcard(redisKey);
        return {
          remaining: Math.max(0, capacity - count),
          limit: capacity,
          resetWindowMs: windowMs,
          raw: { entryCount: count, limit: capacity, windowMs },
        };
      },
    },

    "sliding-window-counter": {
      async consume(key, cost = 1) {
        const redisKey = formatKey("swc", key);
        const [allowed, remStr, retryAfter, reason] = await redisClient.eval(
          SLIDING_WINDOW_COUNTER_LUA,
          1,
          redisKey,
          capacity,
          windowMs,
          cost,
        );
        return {
          allowed: Number(allowed) === 1,
          remaining: Number(remStr),
          limit: capacity,
          retryAfterSeconds: Number(retryAfter),
          waitSeconds: 0,
          resetWindowMs: windowMs,
          reason: reason || null,
        };
      },
      async peek(key) {
        const redisKey = formatKey("swc", key);
        const data = await redisClient.hgetall(redisKey);
        const currUnits = data.curr_units ? Number(data.curr_units) : 0;
        return {
          remaining: Math.max(0, capacity - currUnits),
          limit: capacity,
          resetWindowMs: windowMs,
          raw: { ...data, limit: capacity, windowMs },
        };
      },
    },
  };

  return {
    backend: "redis",
    supportedAlgorithms: Object.keys(adapters),
    get(algorithm = "token-bucket") {
      return adapters[algorithm] ?? null;
    },
  };
}
