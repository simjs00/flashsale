# High-Throughput Flash Sale

A two-project take-home implementation of a limited-stock flash sale:

- `backend/` — Fastify + TypeScript API server with pluggable atomic store (in-memory or Redis).
- `frontend/` — React + Vite UI: sale status, user identifier input, Buy Now, result feedback.

## System diagram

![Alt text](./image.png)

**Hot path (sub-ms target):** API server → Redis Lua script → response. Nothing else is in front of the decision to oversell or not.

**Cold path:** confirmed orders fan out to a durable store / queue (Kafka, Postgres, etc.) for fulfillment. The take-home doesn't require it, so I expose the seam (`SaleStore`) without implementing it.

## Design choices and trade-offs

### Why Fastify
- ~2–3× the routing throughput of Express on Node 20.
- Schema-based validation is built in; no Express middleware soup.
- `app.inject()` makes integration tests fast and isolated (no real port).

### Where concurrency control lives
All four checks happen in a single atomic step inside `SaleStore.reserve()`:
1. Sale window open? (`now ∈ [startsAt, endsAt)`)
2. Has this user already purchased? (idempotency / one-per-user)
3. Is stock > 0?
4. If yes, decrement stock and record the purchase.

Two implementations satisfy this contract:

- **`MemoryStore`** — relies on Node's single-threaded JS event loop. The body of `reserve()` performs no `await` between the read-and-mutate steps, so the entire operation runs in one indivisible turn. No mutex needed; no oversell possible inside one process.
- **`RedisStore`** — loads a Lua script via `SCRIPT LOAD` and calls it with `EVALSHA`. Redis executes Lua atomically, so the same invariants hold across many API server replicas talking to one Redis.

Selecting between them is one env var (`STORE_TYPE`), so the same code path is used in tests, in single-node demos, and in multi-node deployments.

### Why not a database transaction
A row-level lock or `SELECT … FOR UPDATE` would also be correct, but RDBMS commit latency dominates under a thundering herd. Redis with a Lua script is ~50–100 µs per call, leaves the DB out of the hot path entirely, and lets confirmed orders be persisted asynchronously without blocking the user response.

### Why HTTP 409 for sold-out / window-closed
These aren't validation errors (400), they're conflicts with the current state of the resource. The `status` field in the body tells the client which specific conflict — the UI maps them to distinct messages.

### One-per-user enforcement
- Inputs are validated against `^[A-Za-z0-9._@+-]{1,128}$` — covers both emails and opaque user IDs.
- The dedup map / Redis hash is keyed by this string, so the *server* enforces uniqueness regardless of what the client claims.

### Robustness
- The API process is stateless; restarts don't lose business state (it lives in the store).
- `SCRIPT LOAD` is replayed lazily on first call after a `SCRIPT FLUSH` / Redis restart.
- Fastify is configured with `trustProxy: true` so it works behind a load balancer.
- `onClose` hook releases Redis connections cleanly on SIGTERM.

### Trade-offs accepted
- **No queue / no fairness guarantees.** Under massive concurrency, requests race; whoever's Lua script lands first wins. A queue (RabbitMQ, Kafka, Redis Streams) would give FIFO fairness at the cost of latency and complexity — out of scope here.
- **Optimistic over pessimistic.** I don't pre-reserve seats with TTLs. A user could have stock decremented and then crash before seeing the 201 — they still own the order, but they may never see the confirmation. For a take-home this is the right trade; for production i'd add a client-supplied idempotency key on top of the userId so retries are explicit.
- **Stock is not partitioned.** All servers hit one Redis key. For a single product with realistic stock counts this is fine (Redis sustains 100k+ ops/s). To scale further, shard stock across N keys and have each server pick one.

## Running locally

### Backend

```bash
cd backend
npm install
cp .env.example .env       # optional — defaults work
npm run dev                # http://localhost:3001
```

By default the sale starts 10 seconds after process boot and runs for 10 minutes with 1000 units of stock. Override via env: `TOTAL_STOCK=50 SALE_STARTS_AT=2026-06-02T15:00:00Z SALE_ENDS_AT=2026-06-02T15:30:00Z npm run dev`.

To use Redis instead of in-memory (e.g. for multi-process scaling):

```bash
docker run -p 6379:6379 --rm redis:7-alpine
STORE_TYPE=redis npm run dev
```

### Frontend

```bash
cd frontend
npm install
npm run dev                # http://localhost:5173, proxies /api to :3001
```

## Tests

```bash
cd backend
npm test                   # unit + integration (Vitest)
```

What's covered:

- **Unit (`tests/unit/`)** — service logic in isolation: `NOT_STARTED`, `ENDED`, `SOLD_OUT`, dedup, atomic decrement, plus 500-user / 50-stock concurrency invariant.
- **Integration (`tests/integration/`)** — real Fastify app via `app.inject()`: status endpoint, success/conflict/validation paths, lookup endpoint, and a 300-user / 25-stock thundering-herd test that asserts exactly `STOCK` 201s and the rest sold_out.

## Stress test

```bash
cd backend
npm run stress                                   # 10k users, 100 stock
USERS=50000 STOCK=500 CONCURRENCY=1000 npm run stress
```

The driver:
1. Boots the Fastify app in-process on an ephemeral port.
2. Fires `USERS` real HTTP POSTs through `CONCURRENCY` workers, with 10% of requests reusing earlier user IDs to also stress the dedup path.
3. Reports outcome breakdown, p50/p95/p99/max latency, throughput, and **correctness invariants**:
   - successful purchases === `STOCK` (no oversell)
   - unique winning users === unique orderIds === `STOCK`
   - final remaining === 0

Exits non-zero if any invariant fails, so the script is suitable for CI.

### What a passing run looks like

```
=== Outcome breakdown ===
  201 success: 100
  409 sold_out: 8910
  409 already_purchased: 990

=== Throughput ===
  Wall:           4127.3 ms
  Throughput:     2422 req/s

=== Latency (ms) ===
  p50: 1.3
  p95: 4.1
  p99: 9.8
  max: 22.5

=== Correctness invariants ===
  successes:       100 (expected: 100)
  unique winners:  100
  unique orderIds: 100
  remaining:       0 (expected: 0)

  PASS: ✓
```

(Numbers will vary by machine; correctness should not.)

### Interpreting the result
- A non-zero number of `409 already_purchased` in the breakdown is **expected and desired** — it proves dedup is doing its job under contention.
- If `successes` ever exceeds `STOCK`, the system overspills. The atomic store contract is broken; the test would fail.
- If `unique winners < successes`, a single user got more than one item. Same contract violation.

## Deliverables checklist

| Requirement | Where |
|---|---|
| Configurable sale window | `backend/src/config.ts` (`SALE_STARTS_AT`, `SALE_ENDS_AT`) |
| Single product, limited stock | `TOTAL_STOCK` env, enforced in `MemoryStore` / `RedisStore` |
| One item per user | `purchases` map (memory) / `purchases:{productId}` hash (Redis) |
| Status / purchase / lookup endpoints | `backend/src/routes/sale.ts` |
| React frontend | `frontend/src/App.tsx` |
| System diagram | top of this README |
| Concurrency control | `backend/src/store/memoryStore.ts`, `backend/src/store/redisStore.ts` |
| Robustness / scalability discussion | "Design choices" section above |
| Unit + integration tests | `backend/tests/{unit,integration}` |
| Stress test | `backend/tests/stress/stress.ts` (`npm run stress`) |
