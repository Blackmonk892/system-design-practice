import Redis from "ioredis";

export function createRedisClient({
  url = process.env.REDIS_URL || "redis://127.0.0.1:6379",
  commandTimeoutMs = Number(process.env.REDIS_COMMAND_TIMEOUT_MS || 1500),
  connectTimeoutMs = 2000,
  lazyConnect = false,
} = {}) {
  const client = new Redis(url, {
    commandTimeout: commandTimeoutMs,
    connectTimeout: connectTimeoutMs,
    maxRetriesPerRequest: 1,
    enableReadyCheck: true,
    lazyConnect,
    retryStrategy(times) {
      return Math.min(times * 100, 2000);
    },
  });

  // Prevent unhandled 'error' event crashes when Redis goes down during failure tests
  client.on("error", () => {});

  return client;
}

export async function checkRedisHealth(client) {
  const start = performance.now();
  const pong = await client.ping();
  const latencyMs = Number((performance.now() - start).toFixed(2));
  return {
    healthy: pong === "PONG",
    latencyMs,
    status: client.status,
  };
}

export async function closeRedisClient(client) {
  if (!client) return;
  try {
    await client.quit();
  } catch {
    client.disconnect();
  }
}
