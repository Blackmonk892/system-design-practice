import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createRedisClient, closeRedisClient } from "../../src/redis/client.js";
import { buildApp } from "../../src/server/app.js";

describe("Stage 7: Multi-Instance Global Rate Limit Enforcement", () => {
  let redis1;
  let redis2;

  beforeAll(() => {
    redis1 = createRedisClient();
    redis2 = createRedisClient();
  });

  afterAll(async () => {
    await closeRedisClient(redis1);
    await closeRedisClient(redis2);
  });

  it("enforces one shared quota across two independent HTTP instances (no quota doubling)", async () => {
    const prefix = `multi:${randomUUID()}`;

    const inst1 = buildApp({
      backend: "redis",
      redisClient: redis1,
      keyPrefix: prefix,
      capacity: 6,
      refillRate: 0.05,
      instanceId: "api-node-1",
    });

    const inst2 = buildApp({
      backend: "redis",
      redisClient: redis2,
      keyPrefix: prefix,
      capacity: 6,
      refillRate: 0.05,
      instanceId: "api-node-2",
    });

    const url1 = await inst1.app.listen({ port: 0, host: "127.0.0.1" });
    const url2 = await inst2.app.listen({ port: 0, host: "127.0.0.1" });

    try {
      // Send 14 concurrent requests alternating between Instance 1 and Instance 2
      const requests = Array.from({ length: 14 }, (_, idx) => {
        const targetUrl = idx % 2 === 0 ? url1 : url2;
        return fetch(`${targetUrl}/api/resource`, {
          headers: { "x-api-key": "shared-client-key-99" },
        });
      });

      const responses = await Promise.all(requests);
      const okCount = responses.filter((r) => r.status === 200).length;
      const blockedCount = responses.filter((r) => r.status === 429).length;

      // Global limit is 6 -> NEVER 12!
      expect(okCount).toBe(6);
      expect(blockedCount).toBe(8);

      const seenInstances = new Set(
        responses.map((r) => r.headers.get("x-instance-id")),
      );
      expect(seenInstances.has("api-node-1")).toBe(true);
      expect(seenInstances.has("api-node-2")).toBe(true);
    } finally {
      const keys = await redis1.keys(`${prefix}:*`);
      if (keys.length) await redis1.del(...keys);
      await inst1.app.close();
      await inst2.app.close();
    }
  });

  it("preserves remaining quota when Instance 1 restarts while Instance 2 continues serving", async () => {
    const prefix = `restart:${randomUUID()}`;

    let inst1 = buildApp({
      backend: "redis",
      redisClient: redis1,
      keyPrefix: prefix,
      capacity: 4,
      refillRate: 0.05,
      instanceId: "api-node-1",
    });

    const inst2 = buildApp({
      backend: "redis",
      redisClient: redis2,
      keyPrefix: prefix,
      capacity: 4,
      refillRate: 0.05,
      instanceId: "api-node-2",
    });

    let url1 = await inst1.app.listen({ port: 0, host: "127.0.0.1" });
    const url2 = await inst2.app.listen({ port: 0, host: "127.0.0.1" });

    try {
      // Consume 3 tokens on Instance 1 (1 token left globally)
      for (let i = 0; i < 3; i += 1) {
        const res = await fetch(`${url1}/api/resource`, {
          headers: { "x-api-key": "restart-survive-key" },
        });
        expect(res.status).toBe(200);
      }

      // Simulate Instance 1 crash / restart
      await inst1.app.close();
      inst1 = buildApp({
        backend: "redis",
        redisClient: redis1,
        keyPrefix: prefix,
        capacity: 4,
        refillRate: 0.05,
        instanceId: "api-node-1-restarted",
      });
      url1 = await inst1.app.listen({ port: 0, host: "127.0.0.1" });

      // 4th request hits Instance 2 -> uses final remaining token
      const fourth = await fetch(`${url2}/api/resource`, {
        headers: { "x-api-key": "restart-survive-key" },
      });
      expect(fourth.status).toBe(200);

      // 5th request hits restarted Instance 1 -> must be rejected (429), not reset!
      const fifth = await fetch(`${url1}/api/resource`, {
        headers: { "x-api-key": "restart-survive-key" },
      });
      expect(fifth.status).toBe(429);
    } finally {
      const keys = await redis1.keys(`${prefix}:*`);
      if (keys.length) await redis1.del(...keys);
      await inst1.app.close();
      await inst2.app.close();
    }
  });
});
