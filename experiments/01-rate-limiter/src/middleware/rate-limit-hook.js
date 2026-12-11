import { extractClientIdentity } from "../identity/extract-identity.js";

const VALID_POLICIES = new Set(["fail-open", "fail-closed"]);

export function createRateLimitHook({
  limiterRegistry,
  trustedProxies = [],
  defaultCost = 1,
  defaultAlgorithm = "token-bucket",
  failurePolicy = "fail-closed",
  instanceId = "instance-1",
  metrics = null,
}) {
  if (!VALID_POLICIES.has(failurePolicy)) {
    throw new RangeError(
      `failurePolicy must be 'fail-open' or 'fail-closed', got: ${failurePolicy}`,
    );
  }

  return async function rateLimitPreHandler(request, reply) {
    reply.header("X-Instance-Id", instanceId);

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
        message: `Unsupported algorithm "${requestedAlgo}". Supported: ${limiterRegistry.supportedAlgorithms.join(", ")}`,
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
    let decision;

    try {
      decision = await limiter.consume(scopedKey, routeCost);
    } catch (err) {
      if (metrics) metrics.backendErrors += 1;

      request.log.error(
        {
          err: err.message,
          failurePolicy,
          instanceId,
          client: identity.label,
          algorithm: requestedAlgo,
        },
        "rate limiter backend error",
      );

      if (failurePolicy === "fail-open") {
        if (metrics) metrics.failOpenAllowed += 1;
        reply.header("X-RateLimit-Backend", limiterRegistry.backend || "redis");
        reply.header("X-RateLimit-Degraded", "true");
        reply.header("X-RateLimit-Policy", "fail-open");
        return;
      }

      if (metrics) metrics.failClosedRejected += 1;
      reply.header("Retry-After", "5");
      reply.header("X-RateLimit-Policy", "fail-closed");
      return reply.code(503).send({
        error: "Service Unavailable",
        message:
          "Rate limiter storage unavailable; failing closed to protect upstream services.",
        instanceId,
        retryAfterSeconds: 5,
      });
    }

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
      if (metrics) metrics.throttled429 += 1;
      reply.header("Retry-After", String(decision.retryAfterSeconds));

      return reply.code(429).send({
        error: "Too Many Requests",
        instanceId,
        backend: limiterRegistry.backend || "memory",
        algorithm: requestedAlgo,
        message: `Rate limit exceeded. Retry after ${decision.retryAfterSeconds} second(s).`,
        retryAfterSeconds: decision.retryAfterSeconds,
        limit: decision.limit,
        remaining: remainingWhole,
      });
    }

    if (metrics) metrics.allowed200 += 1;
  };
}
