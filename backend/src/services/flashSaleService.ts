import type { SaleStore } from '../store/index.js';
import type { AppConfig } from '../config.js';
import type { ReserveOutcome, SaleState, SaleStatus, UserPurchase } from '../types.js';

export class FlashSaleService {
  constructor(
    private readonly store: SaleStore,
    private readonly config: AppConfig,
  ) {}

  async getStatus(now = Date.now()): Promise<SaleStatus> {
    const remaining = await this.store.getRemaining();
    const { sale, product } = this.config;
    const state: SaleState =
      now < sale.startsAt
        ? 'upcoming'
        : now >= sale.endsAt
          ? 'ended'
          : remaining <= 0
            ? 'sold_out'
            : 'active';

    return {
      productId: product.id,
      productName: product.name,
      state,
      startsAt: new Date(sale.startsAt).toISOString(),
      endsAt: new Date(sale.endsAt).toISOString(),
      totalStock: product.totalStock,
      remaining,
      serverTime: new Date(now).toISOString(),
    };
  }

  async purchase(userId: string, now = Date.now()): Promise<ReserveOutcome> {
    return this.store.reserve(userId, now);
  }

  async getUserPurchase(userId: string): Promise<UserPurchase | null> {
    return this.store.getPurchase(userId);
  }
}

const USER_ID_RE = /^[A-Za-z0-9._@+-]{1,128}$/;
export function isValidUserId(value: unknown): value is string {
  return typeof value === 'string' && USER_ID_RE.test(value);
}
