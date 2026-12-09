# Requirements & Scope — Chapter 01: Rate Limiter

## 1. Problem Statement
Enforce configurable, weighted traffic quotas across multiple stateless API instances without race conditions, client-side clock drift, or silent failure modes.

## 2. Core Functional Requirements
* **Algorithms:**
  1. Token Bucket (capacity, refill rate, weighted cost, burst support, Retry-After)
  2. Leaky Bucket (queue capacity, fixed drain rate, overflow rejection, backpressure)
  3. Sliding Window Log (exact timestamps) & Sliding Window Counter (weighted overlap approximation)
* **Identity Priority:** Authenticated User ID -> Hashed API Key -> Normalized IP (with trusted proxy rules).
* **HTTP Contract:** Pre-handler evaluation, HTTP 429 on rejection, `Retry-After` (seconds), and `X-RateLimit-*` headers.
* **Distributed State & Resilience:** Redis + atomic Lua scripts (`REDIS TIME`), TTL cleanup, and explicit `fail-open` vs `fail-closed` policies.

## 3. Explicit Scope Boundaries
* **In Scope:** Local multi-process Fastify instances sharing Dockerized Redis; empirical k6 benchmarks; failure/recovery tests.
* **Out of Scope:** Full OAuth/JWT auth server, multi-region WAN replication, Redis Cluster/Sentinel theater, or durable disk-backed queues for the in-memory Leaky Bucket.

## 4. Success Criteria
1. 100% pass rate on deterministic Vitest unit suites.
2. Zero quota multiplication when concurrent requests split across 2+ Fastify instances.
3. Verified `fail-open` and `fail-closed` behavior during simulated Redis outages and restarts.
4. Recorded k6 latency percentiles (p50/p90/p95/p99) and resource usage up to 1M requests.
