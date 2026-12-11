![alt text](image.png)
![alt text](image-1.png)
![alt text](image-2.png)

| Algorithm              | Backend | Routing | Sent | 200 OK | 429 | 503 | Avg (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Notes                                         |
| :--------------------- | :------ | :------ | :--- | :----- | :-- | :-- | :------- | :------- | :------- | :------- | :-------------------------------------------- |
| token-bucket           | redis   | multi   | 20   | 12     | 8   | 0   | 778.26   | 773.50   | 1241.00  | 1392.60  | Max Retry-After: 1s                           |
| leaky-bucket           | unknown | multi   | 20   | 0      | 0   | 20  | 754.37   | 801.60   | 831.30   | 834.40   | Unsupported in Redis mode (memory-only queue) |
| sliding-window-log     | redis   | multi   | 20   | 10     | 10  | 0   | 421.08   | 398.50   | 717.40   | 727.20   | Max Retry-After: 5s                           |
| sliding-window-counter | redis   | multi   | 20   | 10     | 10  | 0   | 490.80   | 483.80   | 757.20   | 795.80   | Max Retry-After: 2s                           |
