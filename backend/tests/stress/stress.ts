/**
 * Stress test driver.
 *
 * Spins up the Fastify app in-process on an ephemeral port, then fires N
 * concurrent purchase requests against it via a real HTTP client. Reports
 * latency percentiles, throughput, and correctness invariants:
 *   - successful purchases must equal stock (no oversell)
 *   - no single user may purchase twice
 *
 * Usage:
 *   pnpm stress                 # default: 10_000 users, 100 stock
 *   USERS=50000 STOCK=500 pnpm stress
 */
import { performance } from 'node:perf_hooks';
import { buildApp } from '../../src/app.js';

const USERS = Number(process.env.USERS ?? 10_000);
const STOCK = Number(process.env.STOCK ?? 100);
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 500);
const DUP_RATE = Number(process.env.DUP_RATE ?? 0.1); // 10% of requests reuse a userId

interface Result {
  status: number;
  body: { status?: string; orderId?: string };
  latencyMs: number;
}

function pct(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx]!;
}

async function main() {
  const now = Date.now();
  const handle = await buildApp({
    port: 0,
    host: '127.0.0.1',
    logLevel: 'silent',
    product: { id: 'stress', name: 'Stress Product', totalStock: STOCK },
    sale: { startsAt: now - 1_000, endsAt: now + 5 * 60_000 },
    store: { type: 'memory', redisUrl: '' },
  });
  const address = await handle.app.listen({ port: 0, host: '127.0.0.1' });
  console.log(`Server bound at ${address}`);
  console.log(`Plan: USERS=${USERS}, STOCK=${STOCK}, CONCURRENCY=${CONCURRENCY}, DUP_RATE=${DUP_RATE}`);

  const userIds: string[] = Array.from({ length: USERS }, (_, i) => {
    if (Math.random() < DUP_RATE && i > 0) {
      return `user_${Math.floor(Math.random() * i)}`;
    }
    return `user_${i}`;
  });

  let idx = 0;
  const results: Result[] = [];

  async function worker() {
    while (true) {
      const i = idx++;
      if (i >= userIds.length) return;
      const userId = userIds[i]!;
      const start = performance.now();
      const res = await fetch(`${address}/api/sale/purchase`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ userId }),
      });
      const body = (await res.json()) as Result['body'];
      results.push({ status: res.status, body, latencyMs: performance.now() - start });
    }
  }

  const wallStart = performance.now();
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  const wallMs = performance.now() - wallStart;

  // Aggregate
  const byStatus = new Map<string, number>();
  for (const r of results) {
    const key = `${r.status} ${r.body.status ?? 'unknown'}`;
    byStatus.set(key, (byStatus.get(key) ?? 0) + 1);
  }

  const successes = results.filter((r) => r.status === 201);
  const successUsers = new Set(
    successes.map((_, i) => userIds[results.indexOf(successes[i]!)]!),
  );
  const orderIds = new Set(successes.map((r) => r.body.orderId));

  const latencies = results.map((r) => r.latencyMs);

  console.log('\n=== Outcome breakdown ===');
  for (const [k, v] of [...byStatus.entries()].sort()) console.log(`  ${k}: ${v}`);

  console.log('\n=== Throughput ===');
  console.log(`  Wall:           ${wallMs.toFixed(1)} ms`);
  console.log(`  Throughput:     ${((results.length / wallMs) * 1000).toFixed(0)} req/s`);

  console.log('\n=== Latency (ms) ===');
  console.log(`  p50: ${pct(latencies, 50).toFixed(1)}`);
  console.log(`  p95: ${pct(latencies, 95).toFixed(1)}`);
  console.log(`  p99: ${pct(latencies, 99).toFixed(1)}`);
  console.log(`  max: ${pct(latencies, 100).toFixed(1)}`);

  console.log('\n=== Correctness invariants ===');
  console.log(`  successes:       ${successes.length} (expected: ${STOCK})`);
  console.log(`  unique winners:  ${successUsers.size}`);
  console.log(`  unique orderIds: ${orderIds.size}`);
  const finalStatus = await (await fetch(`${address}/api/sale/status`)).json();
  console.log(`  remaining:       ${finalStatus.remaining} (expected: 0)`);

  const passOversell = successes.length === STOCK;
  const passUnique = successUsers.size === successes.length;
  const passOrderUnique = orderIds.size === successes.length;
  const passDrain = finalStatus.remaining === 0;
  const ok = passOversell && passUnique && passOrderUnique && passDrain;
  console.log(`\n  PASS: ${ok ? '✓' : '✗'}`);

  await handle.app.close();
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
