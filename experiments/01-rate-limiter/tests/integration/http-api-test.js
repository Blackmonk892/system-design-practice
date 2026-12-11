import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/server/app.js';

function createFakeClock(startMs = 1_700_000_000_000) {
  let nowMs = startMs;
  return {
    now: () => nowMs,
    advanceMs: (deltaMs) => {
      nowMs += deltaMs;
    },
  };
}

describe('Fastify Rate-Limited HTTP API (Stage 5)', () => {
  let currentApp = null;

  afterEach(async () => {
    if (currentApp) {
      await currentApp.close();
      currentApp = null;
    }
  });

  it('enforces burst limit, sets rate-limit headers, and returns 429 with Retry-After', async () => {
    const clock = createFakeClock();
    const { app } = buildApp({
      capacity: 3,
      refillRate: 1,
      clock: clock.now,
    });
    currentApp = app;

    for (let i = 0; i < 3; i += 1) {
      const res = await app.inject({
        method: 'GET',
        url: '/api/resource',
        headers: { 'x-api-key': 'secret-client-key-123' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.headers['x-ratelimit-limit']).toBe('3');
      expect(res.headers['x-ratelimit-remaining']).toBe(String(2 - i));
    }

    const blocked = await app.inject({
      method: 'GET',
      url: '/api/resource',
      headers: { 'x-api-key': 'secret-client-key-123' },
    });

    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['retry-after']).toBe('1');
    expect(blocked.headers['x-ratelimit-remaining']).toBe('0');

    const body = blocked.json();
    expect(body.error).toBe('Too Many Requests');
    expect(body.retryAfterSeconds).toBe(1);

    // Advance 1000ms -> 1 token refills -> succeeds again
    clock.advanceMs(1000);
    const recovered = await app.inject({
      method: 'GET',
      url: '/api/resource',
      headers: { 'x-api-key': 'secret-client-key-123' },
    });
    expect(recovered.statusCode).toBe(200);
  });

  it('charges higher token cost on /api/expensive and shares bucket per identity', async () => {
    const clock = createFakeClock();
    const { app } = buildApp({
      capacity: 6,
      refillRate: 1,
      clock: clock.now,
    });
    currentApp = app;

    const authHeader = { authorization: 'Bearer user:anand_42' };

    // Costs 5 tokens -> 1 token remaining
    const heavyRes = await app.inject({
      method: 'POST',
      url: '/api/expensive',
      headers: authHeader,
    });
    expect(heavyRes.statusCode).toBe(200);
    expect(heavyRes.headers['x-ratelimit-remaining']).toBe('1');
    expect(heavyRes.headers['x-ratelimit-cost']).toBe('5');

    // Second expensive call needs 5 tokens, only 1 left -> rejected with Retry-After = 4s
    const blockedHeavy = await app.inject({
      method: 'POST',
      url: '/api/expensive',
      headers: authHeader,
    });
    expect(blockedHeavy.statusCode).toBe(429);
    expect(blockedHeavy.headers['retry-after']).toBe('4');

    // Light endpoint costs 1 token -> still succeeds using the last remaining token!
    const lightRes = await app.inject({
      method: 'GET',
      url: '/api/resource',
      headers: authHeader,
    });
    expect(lightRes.statusCode).toBe(200);
    expect(lightRes.headers['x-ratelimit-remaining']).toBe('0');
  });

  it('ignores spoofed X-Forwarded-For from untrusted peer IPs', async () => {
    const clock = createFakeClock();
    const { app } = buildApp({
      capacity: 1,
      refillRate: 1,
      clock: clock.now,
      trustedProxies: ['10.0.0.1'], // 127.0.0.1 (inject default) is NOT trusted
    });
    currentApp = app;

    const first = await app.inject({
      method: 'GET',
      url: '/api/resource',
      headers: { 'x-forwarded-for': '203.0.113.10' },
    });
    expect(first.statusCode).toBe(200);

    // Attacker changes X-Forwarded-For trying to bypass IP limit
    const spoofed = await app.inject({
      method: 'GET',
      url: '/api/resource',
      headers: { 'x-forwarded-for': '203.0.113.99' },
    });
    expect(spoofed.statusCode).toBe(429);
  });

  it('keeps /health and /debug/limiter unthrottled while never exposing raw API keys', async () => {
    const clock = createFakeClock();
    const { app } = buildApp({
      capacity: 1,
      refillRate: 1,
      clock: clock.now,
    });
    currentApp = app;

    const rawSecret = 'super-secret-api-key-999';
    await app.inject({
      method: 'GET',
      url: '/api/resource',
      headers: { 'x-api-key': rawSecret },
    });

    const debugRes = await app.inject({
      method: 'GET',
      url: '/debug/limiter',
      headers: { 'x-api-key': rawSecret },
    });

    expect(debugRes.statusCode).toBe(200);
    const debugJson = debugRes.json();
    expect(debugJson.identity).toMatch(/^apikey:[a-f0-9]{16}$/);
    expect(JSON.stringify(debugJson)).not.toContain(rawSecret);

    const healthRes = await app.inject({ method: 'GET', url: '/health' });
    expect(healthRes.statusCode).toBe(200);
  });
});