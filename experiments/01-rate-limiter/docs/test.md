![alt text](image.png)
![alt text](image-1.png)
![alt text](image-2.png)

| Algorithm              | Backend | Routing | Sent | 200 OK | 429 | 503 | Avg (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Notes                                         |
| :--------------------- | :------ | :------ | :--- | :----- | :-- | :-- | :------- | :------- | :------- | :------- | :-------------------------------------------- |
| token-bucket           | redis   | multi   | 20   | 12     | 8   | 0   | 778.26   | 773.50   | 1241.00  | 1392.60  | Max Retry-After: 1s                           |
| leaky-bucket           | unknown | multi   | 20   | 0      | 0   | 20  | 754.37   | 801.60   | 831.30   | 834.40   | Unsupported in Redis mode (memory-only queue) |
| sliding-window-log     | redis   | multi   | 20   | 10     | 10  | 0   | 421.08   | 398.50   | 717.40   | 727.20   | Max Retry-After: 5s                           |
| sliding-window-counter | redis   | multi   | 20   | 10     | 10  | 0   | 490.80   | 483.80   | 757.20   | 795.80   | Max Retry-After: 2s                           |

# Load Test & Benchmark Results — Chapter 01

## 1. Test Environment Specifications

- **Host Machine:** Windows + WSL2 Docker Desktop, AMD Athlon Silver 7120U (2 cores / 2 threads), 8 GB RAM
- **Node.js:** v22.18.0 (Native ESM, 2 Fastify processes on `:3000` and `:3001`)
- **Redis:** `redis:7-alpine` in Docker (`maxmemory 256mb`, atomic Lua scripts with `REDIS TIME`)
- **Load Generator:** Native Windows `k6 v2.4.0` (`shared-iterations` executor)

## 2. Progressive Scaling Results (Measured)

| Run | Target Reqs | Completed | VUs | Key Pool | RPS    | Allowed (200) | Throttled (429) | Fail-Closed (503) | med / p50 (ms) | p95 (ms) | Notes                                                   |
| :-- | :---------- | :-------- | :-- | :------- | :----- | :------------ | :-------------- | :---------------- | :------------- | :------- | :------------------------------------------------------ |
| 1   | 1,000       | 1,000     | 5   | 50       | 364.77 | 1,000         | 0               | 0 (0.00%)         | 9.63           | 23.99    | Warmup; fits within initial burst ($50 \times 100$)     |
| 2   | 10,000      | 10,000    | 8   | 3        | 562.75 | 2,958         | 7,042           | 0 (0.00%)         | 10.49          | 28.85    | Exact quota match ($2,958$ vs $2,955$ theoretical)      |
| 3   | 100,000     | 100,000   | 10  | 5        | 338.35 | 67,582        | 32,401          | 17 (0.017%)       | 18.43          | 69.42    | Live web dashboard enabled; 99.98% clean                |
| 4   | 1,000,000   | 581,090   | 10  | 5        | 322.82 | 352,609       | 228,149         | 332 (0.057%)      | 16.61          | 79.43    | Hit 30m `maxDuration` cap; flat p50 proves $O(1)$ state |

## 3. Key Hardware & Architecture Takeaways

- **O(1) State Stability:** Median latency stayed flat (`16.97ms` at 10K vs `16.61ms` at 581K) over 30 minutes of continuous traffic, confirming bounded Redis hash memory and `PEXPIRE` cleanup.
- **Single-Host CPU Ceiling:** On a 2-core CPU running k6, two Node processes, and WSL2 Docker simultaneously, throughput saturates around `320–560 req/s`.
- **Fail-Closed Protection Under OS Stalls:** When a 38.5s Windows/WSL2 scheduling stall occurred mid-run, `commandTimeout` + `fail-closed` shed `0.057%` of requests with `503` instead of allowing unthrottled bursts.
