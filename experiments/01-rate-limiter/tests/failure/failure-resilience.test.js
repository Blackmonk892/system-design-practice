import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createRedisClient, closeRedisClient } from "../../src/redis/client.js";
import { buildApp } from "../../src/server/app.js";

describe("Stage 8: Failure, Timeout, Malformed State & Recovery Policies", () => {
  it("enforces fail-closed (HTTP 503) when Redis is unreachable at startup", async () => {
    const deadRedis = createRedisClient({
      url: "redis://127.0.0.1:6399", // closed port
      commandTimeoutMs: 100,
      connectTimeoutMs: 100,
    });

    const { app, metrics } = buildApp({
      backend: "redis",
      redisClient: deadRedis,
      failurePolicy: "fail-closed",
    });

    try {
      const res = await app.inject({
        method: "GET",
        url: "/api/resource",
        headers: { "x-api-key": "outage-test-key-01" },
      });

      expect(res.statusCode).toBe(503);
      expect(res.headers["x-ratelimit-policy"]).toBe("fail-closed");
      expect(res.headers["retry-after"]).toBe("5");
      expect(metrics.failClosedRejected).toBe(1);
    } finally {
      await app.close();
      await closeRedisClient(deadRedis);
    }
  });

  it("enforces fail-open (HTTP 200 + degraded header) when Redis is unreachable", async () => {
    const deadRedis = createRedisClient({
      url: "redis://127.0.0.1:6399",
      commandTimeoutMs: 100,
      connectTimeoutMs: 100,
    });

    const { app, metrics } = buildApp({
      backend: "redis",
      redisClient: deadRedis,
      failurePolicy: "fail-open",
    });

    try {
      const res = await app.inject({
        method: "GET",
        url: "/api/resource",
        headers: { "x-api-key": "outage-test-key-02" },
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers["x-ratelimit-degraded"]).toBe("true");
      expect(res.headers["x-ratelimit-policy"]).toBe("fail-open");
      expect(metrics.failOpenAllowed).toBe(1);
    } finally {
      await app.close();
      await closeRedisClient(deadRedis);
    }
  });

  it("recovers automatically after Redis disconnects and reconnects", async () => {
    const prefix = `recover:${randomUUID()}`;
    const redis = createRedisClient({ commandTimeoutMs: 1000 });
    const { app } = buildApp({
      backend: "redis",
      redisClient: redis,
      keyPrefix: prefix,
      capacity: 2,
      refillRate: 0.1,
      failurePolicy: "fail-closed",
    });

    try {
      // Wait for initial TCP handshake + ready check before testing disconnect
      await redis.ping();

      // Healthy before disconnect (1/2 tokens used)
      const ok1 = await app.inject({
        method: "GET",
        url: "/api/resource",
        headers: { "x-api-key": "recovery-client-key" },
      });
      expect(ok1.statusCode).toBe(200);

      // Simulate sudden disconnect
      redis.disconnect();
      const duringOutage = await app.inject({
        method: "GET",
        url: "/api/resource",
        headers: { "x-api-key": "recovery-client-key" },
      });
      expect(duringOutage.statusCode).toBe(503);

      // Reconnect and resume normal quota enforcement (2/2 tokens used)
      await redis.connect();
      await redis.ping();
      const afterRecovery = await app.inject({
        method: "GET",
        url: "/api/resource",
        headers: { "x-api-key": "recovery-client-key" },
      });
      expect(afterRecovery.statusCode).toBe(200);

      // Quota is now exhausted (2/2 used) -> 429
      const throttled = await app.inject({
        method: "GET",
        url: "/api/resource",
        headers: { "x-api-key": "recovery-client-key" },
      });
      expect(throttled.statusCode).toBe(429);
    } finally {
      const keys = await redis.keys(`${prefix}:*`);
      if (keys.length) await redis.del(...keys);
      await app.close();
      await closeRedisClient(redis);
    }
  });

  it("handles malformed Redis state, invalid client identity, and cost exceeding capacity", async () => {
    const prefix = `edge:${randomUUID()}`;
    const redis = createRedisClient();
    const { app } = buildApp({
      backend: "redis",
      redisClient: redis,
      keyPrefix: prefix,
      capacity: 3, // smaller than /api/expensive cost (5)
      refillRate: 1,
    });

    try {
      // 1. Corrupt the Redis hash directly with non-numeric garbage
      const corruptKey = `${prefix}:tb:token-bucket:user:corrupt_user`;
      await redis.hset(
        corruptKey,
        "tokens",
        "not-a-number",
        "last_refill_ms",
        "garbage",
      );

      // Lua script safely resets corrupted state instead of crashing with 500
      const recoveredRes = await app.inject({
        method: "GET",
        url: "/api/resource",
        headers: { authorization: "Bearer user:corrupt_user" },
      });
      expect(recoveredRes.statusCode).toBe(200);

      // 2. Invalid client identity -> 400 Bad Request
      const badIdRes = await app.inject({
        method: "GET",
        url: "/api/resource",
        headers: { authorization: "Bearer user:bad;DROP TABLE users" },
      });
      expect(badIdRes.statusCode).toBe(400);

      // 3. Request cost (5) exceeds bucket capacity (3) -> clean 429 rejection
      const tooExpensiveRes = await app.inject({
        method: "POST",
        url: "/api/expensive",
        headers: { authorization: "Bearer user:valid_user_1" },
      });
      expect(tooExpensiveRes.statusCode).toBe(429);
    } finally {
      const keys = await redis.keys(`${prefix}:*`);
      if (keys.length) await redis.del(...keys);
      await app.close();
      await closeRedisClient(redis);
    }
  });
});
