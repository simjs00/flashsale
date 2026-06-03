import { randomBytes } from 'node:crypto';
import type { SaleStore } from './index.js';
import type { ReserveOutcome, UserPurchase } from '../types.js';

/**
 * In-memory atomic store.
 *
 * Correctness relies on Node.js's single-threaded JS execution: the reserve()
 * function performs no `await` between its read-and-mutate steps, so it runs
 * as one indivisible turn of the event loop. No external lock needed.
 */
export class MemoryStore implements SaleStore {
  private remaining: number;
  private readonly purchases = new Map<string, UserPurchase>();

  constructor(
    private readonly saleStartsAt: number,
    private readonly saleEndsAt: number,
    totalStock: number,
  ) {
    this.remaining = totalStock;
  }

  async reserve(userId: string, now: number): Promise<ReserveOutcome> {
    if (now < this.saleStartsAt) return { kind: 'NOT_STARTED' };
    if (now >= this.saleEndsAt) return { kind: 'ENDED' };

    const existing = this.purchases.get(userId);
    if (existing) return { kind: 'ALREADY_PURCHASED', orderId: existing.orderId };

    if (this.remaining <= 0) return { kind: 'SOLD_OUT' };

    const orderId = `ord_${randomBytes(8).toString('hex')}`;
    this.remaining -= 1;
    this.purchases.set(userId, { orderId, purchasedAt: new Date(now).toISOString() });
    return { kind: 'SUCCESS', orderId };
  }

  async getRemaining(): Promise<number> {
    return this.remaining;
  }

  async getPurchase(userId: string): Promise<UserPurchase | null> {
    return this.purchases.get(userId) ?? null;
  }

  async reset(totalStock: number): Promise<void> {
    this.remaining = totalStock;
    this.purchases.clear();
  }

  async close(): Promise<void> {
    // no-op
  }
}
