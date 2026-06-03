import type { ReserveOutcome, UserPurchase } from '../types.js';

export interface SaleStore {
  /**
   * Atomically check sale window + dedup + decrement stock + record purchase.
   * MUST be race-free under concurrent invocations.
   */
  reserve(userId: string, now: number): Promise<ReserveOutcome>;

  /** Read-only view of current remaining stock. */
  getRemaining(): Promise<number>;

  /** Look up a user's prior purchase, if any. */
  getPurchase(userId: string): Promise<UserPurchase | null>;

  /** Reset state — used by tests. */
  reset(totalStock: number): Promise<void>;

  /** Release any external resources. */
  close(): Promise<void>;
}
