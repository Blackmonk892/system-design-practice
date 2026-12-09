# Architecture Decision Records (ADRs) — Chapter 01

## ADR-001: Native ES Modules (.js) on Node.js 22
Use standard JavaScript with `"type": "module"` directly on Node 22 without TypeScript transpilation to eliminate build overhead and keep stack traces 1:1 with source files.

## ADR-002: Atomic Redis Lua Scripts + Server Clock
Execute distributed read-refill-consume-TTL transitions inside single Redis Lua scripts using `REDIS TIME` as the single clock authority to prevent lost-update race conditions and host clock skew.

## ADR-003: Admission Control vs. Traffic Shaping
Model Token Bucket and Sliding Window as immediate synchronous admission gates, while implementing Leaky Bucket as a bounded draining queue to make burst-allowance vs. rate-smoothing trade-offs explicit.

## ADR-004: Progressive Volume Benchmarking
Scale k6 load tests by total request volume (1K -> 10K -> 100K -> 1M) at controlled VU concurrency so client-side CPU starvation on a dual-core laptop does not corrupt latency measurements.
