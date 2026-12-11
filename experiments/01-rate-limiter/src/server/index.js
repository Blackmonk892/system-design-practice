import { buildApp } from "./app.js";
import { createRedisClient, closeRedisClient } from "../redis/client.js";

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const INSTANCE_ID = process.env.INSTANCE_ID || `api-${PORT}`;
const BACKEND = process.env.LIMITER_BACKEND || "memory";
const FAILURE_POLICY = process.env.FAILURE_POLICY || "fail-closed";
const CAPACITY = Number(process.env.RATE_LIMIT_CAPACITY || 10);
const REFILL_RATE = Number(process.env.RATE_LIMIT_REFILL_RATE || 2);
const WINDOW_MS = Number(process.env.RATE_LIMIT_WINDOW_MS || 5000);
const TRUSTED_PROXIES = (process.env.TRUSTED_PROXIES || "127.0.0.1,::1")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const redisClient = BACKEND === "redis" ? createRedisClient() : null;

const { app } = buildApp({
  backend: BACKEND,
  redisClient,
  capacity: CAPACITY,
  refillRate: REFILL_RATE,
  windowMs: WINDOW_MS,
  failurePolicy: FAILURE_POLICY,
  instanceId: INSTANCE_ID,
  trustedProxies: TRUSTED_PROXIES,
  enableDebugRoutes: process.env.NODE_ENV !== "production",
  logger: {
    level: process.env.LOG_LEVEL || "info",
  },
});

async function shutdown(signal) {
  app.log.info(
    { signal, instanceId: INSTANCE_ID },
    "shutting down Fastify server gracefully",
  );
  try {
    await app.close();
    await closeRedisClient(redisClient);
    process.exit(0);
  } catch (err) {
    app.log.error({ err }, "error during graceful shutdown");
    process.exit(1);
  }
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

try {
  await app.listen({ port: PORT, host: HOST });
} catch (err) {
  app.log.error(err);
  await closeRedisClient(redisClient);
  process.exit(1);
}
