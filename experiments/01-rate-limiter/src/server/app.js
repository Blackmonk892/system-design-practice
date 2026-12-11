import Fastify from "fastify";
import { createLimiterRegistry } from "../middleware/limiter-registry.js";
import { createRateLimitHook } from "../middleware/rate-limit-hook.js";
import { extractClientIdentity } from "../identity/extract-identity.js";

export function buildApp({
  capacity = 10,
  refillRate = 2,
  windowMs = 5000,
  defaultAlgorithm = "token-bucket",
  clock = () => Date.now(),
  trustedProxies = ["127.0.0.1", "::1"],
  enableDebugRoutes = true,
  logger = false,
} = {}) {
  const app = Fastify({ logger });

  const limiterRegistry = createLimiterRegistry({
    capacity,
    refillRate,
    windowMs,
    clock,
  });

  app.addHook(
    "preHandler",
    createRateLimitHook({
      limiterRegistry,
      trustedProxies,
      defaultCost: 1,
      defaultAlgorithm,
    }),
  );

  app.get("/health", { config: { rateLimitCost: 0 } }, async () => ({
    status: "ok",
    supportedAlgorithms: limiterRegistry.supportedAlgorithms,
    timestamp: new Date(clock()).toISOString(),
  }));

  app.get(
    "/api/resource",
    { config: { rateLimitCost: 1 } },
    async (request) => ({
      ok: true,
      endpoint: "/api/resource",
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
      endpoint: "/api/expensive",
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
          return reply
            .code(400)
            .send({
              error: "Bad Request",
              message: `Unsupported algorithm "${requestedAlgo}"`,
            });
        }

        try {
          const identity = extractClientIdentity(request, { trustedProxies });
          const state = limiter.peek(`${requestedAlgo}:${identity.key}`);
          return {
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

  return { app, limiterRegistry };
}
