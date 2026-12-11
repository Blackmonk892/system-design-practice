import { buildApp } from './app.js';

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const CAPACITY = Number(process.env.RATE_LIMIT_CAPACITY || 10);
const REFILL_RATE = Number(process.env.RATE_LIMIT_REFILL_RATE || 2);
const TRUSTED_PROXIES = (process.env.TRUSTED_PROXIES || '127.0.0.1,::1')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const { app } = buildApp({
  capacity: CAPACITY,
  refillRate: REFILL_RATE,
  trustedProxies: TRUSTED_PROXIES,
  enableDebugRoutes: process.env.NODE_ENV !== 'production',
  logger: {
    level: process.env.LOG_LEVEL || 'info',
  },
});

async function shutdown(signal) {
  app.log.info({ signal }, 'shutting down Fastify server gracefully');
  try {
    await app.close();
    process.exit(0);
  } catch (err) {
    app.log.error({ err }, 'error during graceful shutdown');
    process.exit(1);
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

try {
  await app.listen({ port: PORT, host: HOST });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}