# Learning Roadmap

Progress tracker for the 26 system design topics in this lab.

| # | Topic | Status | Notes | Implementation Reference |
|---|-------|--------|-------|--------------------------|
| 1 | Rate Limiter | Not Started | Start with an in-memory token bucket; add a distributed store later. | Token bucket / sliding window designs |
| 2 | LRU Cache | Not Started | Implement the O(1) structure from scratch before reaching for a library. | CLRS / cache internals |
| 3 | Consistent Hashing | Not Started | Study hash ring and virtual node placement. | Consistent Hashing paper |
| 4 | Load Balancer | Not Started | Study L4 vs L7 load balancing and failover behavior. | Nginx / Envoy design notes |
| 5 | URL Shortener | Not Started | Design base62 encoding and collision handling up front. | Design write-ups |
| 6 | Idempotency and Retries | Not Started | Design idempotency keys and backoff strategies. | Retry pattern references |
| 7 | Database Sharding | Not Started | Decide shard key strategy before implementing. | Google SQL sharding / Vitess |
| 8 | Caching Strategies | Not Started | Start with cache-aside and TTL semantics. | Cache pattern references |
| 9 | Content Delivery Network | Not Started | Study cache keys and edge configuration. | CDN design basics |
| 10 | Bloom Filters | Not Started | Work through the probability math and sizing. | Bloom filter paper |
| 11 | Geohashing | Not Started | Compare grid and geohash approaches. | Geohash algorithm |
| 12 | Inverted Index and Search | Not Started | Tokenize documents into postings lists. | Search engine design |
| 13 | Message Queue | Not Started | Study broker semantics and persistence. | Kafka / RabbitMQ design |
| 14 | Circuit Breaker | Not Started | Implement closed / open / half-open states. | Circuit breaker pattern |
| 15 | Write-Ahead Log | Not Started | Study fsync ordering and recovery. | Storage engine WAL designs |
| 16 | Event Sourcing | Not Started | Study event store and snapshot strategies. | Event sourcing patterns |
| 17 | Database Replication | Not Started | Study primary / replica failover. | Replication documentation |
| 18 | Stream Processing and Windowing | Not Started | Study watermarks and windowing semantics. | Stream processing concepts |
| 19 | Distributed Locks | Not Started | Use a coordination service rather than hand-rolling. | Etcd / ZooKeeper locks |
| 20 | Leader Election | Not Started | Map to Raft leader election behavior. | Raft paper |
| 21 | Gossip Protocol | Not Started | Study membership and failure detection. | Gossip literature |
| 22 | Merkle Trees | Not Started | Study log integrity and tree proofs. | Merkle tree design |
| 23 | Raft Consensus | Not Started | Study log replication and safety. | Raft paper |
| 24 | Distributed Tracing | Not Started | Study trace context propagation. | W3C trace context |
| 25 | Authorization Systems | Not Started | Study RBAC and ABAC evaluation. | AuthN / AuthZ patterns |
| 26 | Capacity Estimation | Not Started | Practice back-of-the-envelope math. | Capacity planning basics |
