import { describe, it, expect, beforeEach } from 'vitest';
import { MemoryStore } from '../../src/store/memoryStore.js';
import { FlashSaleService, isValidUserId } from '../../src/services/flashSaleService.js';
import type { AppConfig } from '../../src/config.js';

function makeService(opts: { stock?: number; startsAt?: number; endsAt?: number } = {}) {
  const now = Date.now();
  const startsAt = opts.startsAt ?? now - 1000;
  const endsAt = opts.endsAt ?? now + 60_000;
  const stock = opts.stock ?? 5;
  const config: AppConfig = {
    port: 0,
    host: '127.0.0.1',
    logLevel: 'silent',
    product: { id: 'p', name: 'P', totalStock: stock },
    sale: { startsAt, endsAt },
    store: { type: 'memory', redisUrl: '' },
  };
  const store = new MemoryStore(startsAt, endsAt, stock);
  return { service: new FlashSaleService(store, config), store, config };
}

describe('isValidUserId', () => {
  it('accepts valid identifiers', () => {
    expect(isValidUserId('alice')).toBe(true);
    expect(isValidUserId('alice@example.com')).toBe(true);
    expect(isValidUserId('user_123.test')).toBe(true);
  });
  it('rejects invalid identifiers', () => {
    expect(isValidUserId('')).toBe(false);
    expect(isValidUserId('a b')).toBe(false);
    expect(isValidUserId('hax<script>')).toBe(false);
    expect(isValidUserId('a'.repeat(129))).toBe(false);
    expect(isValidUserId(42 as unknown)).toBe(false);
  });
});

describe('FlashSaleService — single-threaded behavior', () => {
  let svc: FlashSaleService;
  beforeEach(() => {
    ({ service: svc } = makeService({ stock: 3 }));
  });

  it('returns NOT_STARTED before window', async () => {
    const { service } = makeService({ startsAt: Date.now() + 60_000, endsAt: Date.now() + 120_000 });
    const r = await service.purchase('alice');
    expect(r.kind).toBe('NOT_STARTED');
  });

  it('returns ENDED after window', async () => {
    const { service } = makeService({ startsAt: Date.now() - 60_000, endsAt: Date.now() - 30_000 });
    const r = await service.purchase('alice');
    expect(r.kind).toBe('ENDED');
  });

  it('succeeds on first attempt and decrements stock', async () => {
    const r = await svc.purchase('alice');
    expect(r.kind).toBe('SUCCESS');
    const status = await svc.getStatus();
    expect(status.remaining).toBe(2);
  });

  it('returns ALREADY_PURCHASED with the original orderId on retry', async () => {
    const first = await svc.purchase('alice');
    if (first.kind !== 'SUCCESS') throw new Error('expected success');
    const second = await svc.purchase('alice');
    expect(second.kind).toBe('ALREADY_PURCHASED');
    if (second.kind === 'ALREADY_PURCHASED') {
      expect(second.orderId).toBe(first.orderId);
    }
  });

  it('returns SOLD_OUT once stock reaches zero', async () => {
    await svc.purchase('a');
    await svc.purchase('b');
    await svc.purchase('c');
    const r = await svc.purchase('d');
    expect(r.kind).toBe('SOLD_OUT');
    const status = await svc.getStatus();
    expect(status.state).toBe('sold_out');
  });
});

describe('FlashSaleService — concurrency', () => {
  it('never oversells under concurrent purchases', async () => {
    const STOCK = 50;
    const USERS = 500;
    const { service } = makeService({ stock: STOCK });
    const userIds = Array.from({ length: USERS }, (_, i) => `user_${i}`);
    const results = await Promise.all(userIds.map((u) => service.purchase(u)));
    const succ = results.filter((r) => r.kind === 'SUCCESS').length;
    const sold = results.filter((r) => r.kind === 'SOLD_OUT').length;
    expect(succ).toBe(STOCK);
    expect(sold).toBe(USERS - STOCK);
    expect((await service.getStatus()).remaining).toBe(0);
  });

  it('never allows one user to buy twice under concurrent retries', async () => {
    const { service } = makeService({ stock: 100 });
    const attempts = Array.from({ length: 50 }, () => service.purchase('alice'));
    const results = await Promise.all(attempts);
    const succ = results.filter((r) => r.kind === 'SUCCESS').length;
    const dup = results.filter((r) => r.kind === 'ALREADY_PURCHASED').length;
    expect(succ).toBe(1);
    expect(dup).toBe(49);
  });
});
