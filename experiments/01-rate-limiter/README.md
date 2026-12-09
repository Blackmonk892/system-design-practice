# Experiment 01: Distributed Production-Oriented Rate Limiter

A progressive engineering lab implementing, benchmarking, and failure-testing a multi-algorithm rate limiter across independent Node.js API instances backed by Redis.

## Target Hardware Envelope
* **OS:** Windows with WSL2 backend (Docker Desktop)
* **CPU:** AMD Athlon Silver 7120U (2 cores / 2 threads)
* **RAM:** 8 GB total system memory

## Stage Roadmap
* **Stage 0:** Repository inspection, requirements, and architecture decisions
* **Stage 1:** In-memory Token Bucket with deterministic time and unit tests
* **Stage 2:** In-memory queue-based Leaky Bucket and behavioral comparison
* **Stage 3:** Sliding Window Log (exact) and Sliding Window Counter (approximate)
* **Stage 4:** Controlled algorithm benchmarks (memory, CPU, accuracy, burst handling)
* **Stage 5:** Fastify HTTP service, identity extraction, weighted routes, HTTP 429 + Retry-After
* **Stage 6:** Docker Compose Redis integration and atomic Lua scripts
* **Stage 7:** Multi-instance Fastify deployment sharing global Redis state
* **Stage 8:** Failure and recovery experiments (fail-open vs. fail-closed, timeouts, restarts)
* **Stage 9:** Progressive k6 load testing (1K to 1M total requests)
* **Stage 10:** Bottleneck analysis, targeted optimization, and production gap documentation
