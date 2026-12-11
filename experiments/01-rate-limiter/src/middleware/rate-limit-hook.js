import { extractClientIdentity } from "../identity/extract-identity.js";

export function createRateLimitHook({
  limiterRegistry,
  trustedProxies = [],
  defaultCost = 1,
  defaultAlgorithm = "token-bucket",
}) {
  return async function rateLimitPreHandler(request, reply) {
    const routeCost =
      request.routeOptions?.config?.rateLimitCost ?? defaultCost;
    if (routeCost === 0) {
      return;
    }

    const requestedAlgo = String(
      request.headers["x-algorithm"] || defaultAlgorithm,
    )
      .trim()
      .toLowerCase();
    const limiter = limiterRegistry.get(requestedAlgo);
    if (!limiter) {
      return reply.code(400).send({
        error: "Bad Request",
        message: `Unsupported algorithm "${requestedAlgo}" for backend "${limiterRegistry.backend || "memory"}". Supported: ${limiterRegistry.supportedAlgorithms.join(", ")}`,
      });
    }

    let identity;
    try {
      identity = extractClientIdentity(request, { trustedProxies });
    } catch (err) {
      return reply.code(err.statusCode || 400).send({
        error: "Bad Request",
        message: err.message,
      });
    }

    request.clientIdentity = identity;
    request.limiterAlgorithm = requestedAlgo;

    const scopedKey = `${requestedAlgo}:${identity.key}`;
    const decision = await limiter.consume(scopedKey, routeCost);

    const remainingWhole = Math.max(0, Math.floor(decision.remaining));
    const resetWindowMs =
      decision.resetWindowMs ?? (await limiter.peek(scopedKey)).resetWindowMs;
    const resetEpochSeconds =
      Math.floor(Date.now() / 1000) + Math.ceil(resetWindowMs / 1000);

    reply.header("X-RateLimit-Backend", limiterRegistry.backend || "memory");
    reply.header("X-RateLimit-Algorithm", requestedAlgo);
    reply.header("X-RateLimit-Limit", String(decision.limit));
    reply.header("X-RateLimit-Remaining", String(remainingWhole));
    reply.header("X-RateLimit-Reset", String(resetEpochSeconds));
    reply.header("X-RateLimit-Cost", String(routeCost));

    if (decision.waitSeconds > 0) {
      reply.header(
        "X-Queue-Wait-Seconds",
        String(Number(decision.waitSeconds.toFixed(3))),
      );
    }

    if (!decision.allowed) {
      reply.header("Retry-After", String(decision.retryAfterSeconds));

      return reply.code(429).send({
        error: "Too Many Requests",
        backend: limiterRegistry.backend || "memory",
        algorithm: requestedAlgo,
        message: `Rate limit exceeded. Retry after ${decision.retryAfterSeconds} second(s).`,
        retryAfterSeconds: decision.retryAfterSeconds,
        limit: decision.limit,
        remaining: remainingWhole,
      });
    }
  };
}
