import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp, type AppHandle } from '../../src/app.js';
import type { AppConfig } from '../../src/config.js';

function testConfig(overrides: Partial<AppConfig> = {}): Partial<AppConfig> {
  const now = Date.now();
  return {
    port: 0,
    host: '127.0.0.1',
    logLevel: 'silent',
    product: { id: 'test-prod', name: 'Test Product', totalStock: 10 },
    sale: { startsAt: now - 1_000, endsAt: now + 60_000 },
    store: { type: 'memory', redisUrl: '' },
    ...overrides,
  };
}

describe('HTTP API integration', () => {
  let handle: AppHandle;
  beforeAll(async () => {
    handle = await buildApp(testConfig());
    await handle.app.ready();
  });
  afterAll(async () => {
    await handle.app.close();
  });

  it('GET /healthz returns ok', async () => {
    const res = await handle.app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
  });

  it('GET /api/sale/status returns active state', async () => {
    const res = await handle.app.inject({ method: 'GET', url: '/api/sale/status' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { state: string; remaining: number };
    expect(body.state).toBe('active');
    expect(body.remaining).toBe(10);
  });

  it('POST /api/sale/purchase succeeds, then idempotently returns 409', async () => {
    const a = await handle.app.inject({
      method: 'POST', url: '/api/sale/purchase', payload: { userId: 'alice@example.com' },
    });
    expect(a.statusCode).toBe(201);
    expect(a.json()).toMatchObject({ status: 'success' });

    const b = await handle.app.inject({
      method: 'POST', url: '/api/sale/purchase', payload: { userId: 'alice@example.com' },
    });
    expect(b.statusCode).toBe(409);
    expect(b.json()).toMatchObject({ status: 'already_purchased' });
  });

  it('POST /api/sale/purchase rejects invalid userId', async () => {
    const res = await handle.app.inject({
      method: 'POST', url: '/api/sale/purchase', payload: { userId: 'has space' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('GET /api/sale/purchase/:userId returns purchase or 404', async () => {
    const yes = await handle.app.inject({ method: 'GET', url: '/api/sale/purchase/alice@example.com' });
    expect(yes.statusCode).toBe(200);
    expect(yes.json()).toMatchObject({ purchased: true });

    const no = await handle.app.inject({ method: 'GET', url: '/api/sale/purchase/nobody' });
    expect(no.statusCode).toBe(404);
  });
});

describe('Sale window enforcement', () => {
  it('rejects purchases before sale starts', async () => {
    const now = Date.now();
    const h = await buildApp(testConfig({ sale: { startsAt: now + 60_000, endsAt: now + 120_000 } }));
    try {
      const res = await h.app.inject({
        method: 'POST', url: '/api/sale/purchase', payload: { userId: 'eve' },
      });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ status: 'not_started' });
    } finally {
      await h.app.close();
    }
  });

  it('rejects purchases after sale ends', async () => {
    const now = Date.now();
    const h = await buildApp(testConfig({ sale: { startsAt: now - 60_000, endsAt: now - 1_000 } }));
    try {
      const res = await h.app.inject({
        method: 'POST', url: '/api/sale/purchase', payload: { userId: 'eve' },
      });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ status: 'ended' });
    } finally {
      await h.app.close();
    }
  });
});

describe('Concurrency under HTTP — no oversell', () => {
  it('exactly stock-many requests succeed under a thundering herd', async () => {
    const STOCK = 25;
    const USERS = 300;
    const h = await buildApp(testConfig({
      product: { id: 'rush', name: 'Rush', totalStock: STOCK },
    }));
    try {
      const responses = await Promise.all(
        Array.from({ length: USERS }, (_, i) =>
          h.app.inject({
            method: 'POST', url: '/api/sale/purchase', payload: { userId: `u${i}` },
          }),
        ),
      );
      const ok = responses.filter((r) => r.statusCode === 201).length;
      const sold = responses.filter((r) => r.json().status === 'sold_out').length;
      expect(ok).toBe(STOCK);
      expect(sold).toBe(USERS - STOCK);
      const status = (await h.app.inject({ method: 'GET', url: '/api/sale/status' })).json();
      expect(status.remaining).toBe(0);
      expect(status.state).toBe('sold_out');
    } finally {
      await h.app.close();
    }
  });
});
