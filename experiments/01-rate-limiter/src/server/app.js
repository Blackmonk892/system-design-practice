import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import Fastify from "fastify";
import { createLimiterRegistry } from "../middleware/limiter-registry.js";
import { createRedisLimiterRegistry } from "../redis/redis-limiter-registry.js";
import { checkRedisHealth } from "../redis/client.js";
import { createRateLimitHook } from "../middleware/rate-limit-hook.js";
import { extractClientIdentity } from "../identity/extract-identity.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const labHtml = readFileSync(join(__dirname, "lab-ui.html"), "utf8");

export function buildApp({
  backend = "memory",
  redisClient = null,
  keyPrefix = "rl:v1",
  capacity = 10,
  refillRate = 2,
  windowMs = 5000,
  defaultAlgorithm = "token-bucket",
  failurePolicy = "fail-closed",
  instanceId = "instance-1",
  clock = () => Date.now(),
  trustedProxies = ["127.0.0.1", "::1"],
  enableDebugRoutes = true,
  logger = false,
} = {}) {
  const app = Fastify({ logger });

  app.addHook("onRequest", async (request, reply) => {
    reply.header("Access-Control-Allow-Origin", "*");
    reply.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    reply.header(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, x-api-key, x-algorithm",
    );
    reply.header(
      "Access-Control-Expose-Headers",
      "X-Instance-Id, X-RateLimit-Backend, X-RateLimit-Algorithm, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, X-RateLimit-Cost, X-Queue-Wait-Seconds, X-RateLimit-Degraded, X-RateLimit-Policy, Retry-After",
    );
    if (request.method === "OPTIONS") {
      return reply.code(204).send();
    }
  });

  const metrics = {
    allowed200: 0,
    throttled429: 0,
    backendErrors: 0,
    failOpenAllowed: 0,
    failClosedRejected: 0,
  };

  const limiterRegistry =
    backend === "redis"
      ? createRedisLimiterRegistry({
          redisClient,
          keyPrefix,
          capacity,
          refillRate,
          windowMs,
        })
      : createLimiterRegistry({ capacity, refillRate, windowMs, clock });

  app.addHook(
    "preHandler",
    createRateLimitHook({
      limiterRegistry,
      trustedProxies,
      defaultCost: 1,
      defaultAlgorithm,
      failurePolicy,
      instanceId,
      metrics,
    }),
  );

  app.get("/lab", { config: { rateLimitCost: 0 } }, async (_request, reply) => {
    return reply.type("text/html; charset=utf-8").send(labHtml);
  });

  app.get(
    "/health",
    { config: { rateLimitCost: 0 } },
    async (_request, reply) => {
      if (backend === "redis") {
        try {
          const redisHealth = await checkRedisHealth(redisClient);
          return {
            status: redisHealth.healthy ? "ok" : "degraded",
            instanceId,
            backend: "redis",
            failurePolicy,
            redis: redisHealth,
            metrics,
            supportedAlgorithms: limiterRegistry.supportedAlgorithms,
          };
        } catch (err) {
          return reply.code(503).send({
            status: "degraded",
            instanceId,
            backend: "redis",
            failurePolicy,
            metrics,
            error: err.message,
          });
        }
      }

      return {
        status: "ok",
        instanceId,
        backend: "memory",
        failurePolicy,
        metrics,
        supportedAlgorithms: limiterRegistry.supportedAlgorithms,
        timestamp: new Date(clock()).toISOString(),
      };
    },
  );

  app.get(
    "/api/resource",
    { config: { rateLimitCost: 1 } },
    async (request) => ({
      ok: true,
      instanceId,
      endpoint: "/api/resource",
      backend,
      algorithm: request.limiterAlgorithm,
      cost: 1,
      identity: request.clientIdentity.label,
    }),
  );

  app.post(
    "/api/expensive",
    { config: { rateLimitCost: 5 } },
    async (request) => ({
      ok: true,
      instanceId,
      endpoint: "/api/expensive",
      backend,
      algorithm: request.limiterAlgorithm,
      cost: 5,
      identity: request.clientIdentity.label,
    }),
  );

  if (enableDebugRoutes) {
    app.get(
      "/debug/limiter",
      { config: { rateLimitCost: 0 } },
      async (request, reply) => {
        const requestedAlgo = String(
          request.headers["x-algorithm"] || defaultAlgorithm,
        )
          .trim()
          .toLowerCase();
        const limiter = limiterRegistry.get(requestedAlgo);
        if (!limiter) {
          return reply.code(400).send({
            error: "Bad Request",
            message: `Unsupported algorithm "${requestedAlgo}"`,
          });
        }

        try {
          const identity = extractClientIdentity(request, { trustedProxies });
          const state = await limiter.peek(`${requestedAlgo}:${identity.key}`);
          return {
            instanceId,
            backend,
            algorithm: requestedAlgo,
            identity: identity.label,
            identityType: identity.type,
            remaining: Number(state.remaining.toFixed(4)),
            limit: state.limit,
            details: state.raw,
          };
        } catch (err) {
          return reply.code(err.statusCode || 400).send({
            error: "Bad Request",
            message: err.message,
          });
        }
      },
    );
  }

  return { app, limiterRegistry, metrics };
}
