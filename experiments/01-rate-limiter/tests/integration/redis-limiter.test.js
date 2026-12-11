import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  createRedisClient,
  checkRedisHealth,
  closeRedisClient,
} from "../../src/redis/client.js";
import { buildApp } from "../../src/server/app.js";

describe("Redis Distributed Rate Limiter (Stage 6 — Real Redis)", () => {
  let redis;
  let redisAvailable = false;

  beforeAll(async () => {
    redis = createRedisClient({
      commandTimeoutMs: 500,
      connectTimeoutMs: 1000,
    });
    try {
      const health = await checkRedisHealth(redis);
      redisAvailable = health.healthy;
    } catch {
      redisAvailable = false;
    }
  });

  afterAll(async () => {
    await closeRedisClient(redis);
  });

  it("connects to live Docker Redis and reports healthy status on /health", async () => {
    if (!redisAvailable) {
      throw new Error(
        "Redis is not running on 127.0.0.1:6379. Start it with: docker compose -f infrastructure/docker-compose.yml up -d",
      );
    }

    const { app } = buildApp({ backend: "redis", redisClient: redis });
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json().backend).toBe("redis");
    expect(res.json().redis.healthy).toBe(true);
    await app.close();
  });

  it("enforces atomic Token Bucket under concurrent burst without race conditions", async () => {
    const prefix = `test:${randomUUID()}`;
    const { app } = buildApp({
      backend: "redis",
      redisClient: redis,
      keyPrefix: prefix,
      capacity: 5,
      refillRate: 0.1, // slow refill so burst stays deterministic
    });

    // Fire 12 simultaneous requests at once
    const responses = await Promise.all(
      Array.from({ length: 12 }, () =>
        app.inject({
          method: "GET",
          url: "/api/resource",
          headers: { "x-api-key": "concurrent-test-key-01" },
        }),
      ),
    );

    const okCount = responses.filter((r) => r.statusCode === 200).length;
    const blockedCount = responses.filter((r) => r.statusCode === 429).length;

    expect(okCount).toBe(5);
    expect(blockedCount).toBe(7);

    // Verify Redis key has positive TTL set
    const keys = await redis.keys(`${prefix}:*`);
    expect(keys.length).toBe(1);
    const pttl = await redis.pttl(keys[0]);
    expect(pttl).toBeGreaterThan(0);

    await redis.del(...keys);
    await app.close();
  });

  it("enforces atomic Sliding Window Log and Sliding Window Counter in Redis", async () => {
    const prefix = `test:${randomUUID()}`;
    const { app } = buildApp({
      backend: "redis",
      redisClient: redis,
      keyPrefix: prefix,
      capacity: 3,
      windowMs: 5000,
    });

    for (const algo of ["sliding-window-log", "sliding-window-counter"]) {
      const responses = await Promise.all(
        Array.from({ length: 6 }, () =>
          app.inject({
            method: "GET",
            url: "/api/resource",
            headers: {
              "x-api-key": "window-test-key-01",
              "x-algorithm": algo,
            },
          }),
        ),
      );

      expect(responses.filter((r) => r.statusCode === 200).length).toBe(3);
      expect(responses.filter((r) => r.statusCode === 429).length).toBe(3);
    }

    const keys = await redis.keys(`${prefix}:*`);
    if (keys.length > 0) await redis.del(...keys);
    await app.close();
  });
});
