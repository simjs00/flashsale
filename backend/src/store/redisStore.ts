import { randomBytes } from 'node:crypto';
import Redis from 'ioredis';
import type { SaleStore } from './index.js';
import type { ReserveOutcome, UserPurchase } from '../types.js';

/**
 * Redis-backed atomic store.
 *
 * All reserve logic runs inside a single Lua script (EVALSHA), so Redis
 * guarantees atomicity across the sale-window check, dedup check, and stock
 * decrement, even under many concurrent app servers.
 *
 * Keys:
 *   stock:{productId}      -> remaining inventory (INT)
 *   purchases:{productId}  -> HASH userId -> orderId
 *   purchased_at:{prodId}  -> HASH userId -> ISO timestamp
 */
const RESERVE_LUA = `
local stockKey = KEYS[1]
local purchasesKey = KEYS[2]
local purchasedAtKey = KEYS[3]
local userId = ARGV[1]
local now = tonumber(ARGV[2])
local startsAt = tonumber(ARGV[3])
local endsAt = tonumber(ARGV[4])
local newOrderId = ARGV[5]
local nowIso = ARGV[6]

if now < startsAt then return {'NOT_STARTED'} end
if now >= endsAt then return {'ENDED'} end

local existing = redis.call('HGET', purchasesKey, userId)
if existing then return {'ALREADY_PURCHASED', existing} end

local stock = tonumber(redis.call('GET', stockKey) or '0')
if stock <= 0 then return {'SOLD_OUT'} end

redis.call('DECR', stockKey)
redis.call('HSET', purchasesKey, userId, newOrderId)
redis.call('HSET', purchasedAtKey, userId, nowIso)
return {'SUCCESS', newOrderId}
`;

export class RedisStore implements SaleStore {
  private readonly client: Redis;
  private readonly stockKey: string;
  private readonly purchasesKey: string;
  private readonly purchasedAtKey: string;
  private reserveSha?: string;

  constructor(
    redisUrl: string,
    productId: string,
    private readonly saleStartsAt: number,
    private readonly saleEndsAt: number,
    private readonly totalStockInit: number,
  ) {
    this.client = new Redis(redisUrl, { lazyConnect: false, maxRetriesPerRequest: 3 });
    this.stockKey = `stock:${productId}`;
    this.purchasesKey = `purchases:${productId}`;
    this.purchasedAtKey = `purchased_at:${productId}`;
  }

  async init(): Promise<void> {
    this.reserveSha = await this.client.script('LOAD', RESERVE_LUA) as string;
    // Initialise stock only if it doesn't already exist (idempotent on restart).
    await this.client.set(this.stockKey, this.totalStockInit, 'NX');
  }

  async reserve(userId: string, now: number): Promise<ReserveOutcome> {
    if (!this.reserveSha) await this.init();
    const orderId = `ord_${randomBytes(8).toString('hex')}`;
    const nowIso = new Date(now).toISOString();
    const result = (await this.client.evalsha(
      this.reserveSha!,
      3,
      this.stockKey,
      this.purchasesKey,
      this.purchasedAtKey,
      userId,
      String(now),
      String(this.saleStartsAt),
      String(this.saleEndsAt),
      orderId,
      nowIso,
    )) as string[];

    const [kind, payload] = result;
    switch (kind) {
      case 'SUCCESS':
        return { kind: 'SUCCESS', orderId: payload! };
      case 'ALREADY_PURCHASED':
        return { kind: 'ALREADY_PURCHASED', orderId: payload! };
      case 'SOLD_OUT':
        return { kind: 'SOLD_OUT' };
      case 'NOT_STARTED':
        return { kind: 'NOT_STARTED' };
      case 'ENDED':
        return { kind: 'ENDED' };
      default:
        throw new Error(`Unexpected Lua result: ${JSON.stringify(result)}`);
    }
  }

  async getRemaining(): Promise<number> {
    const v = await this.client.get(this.stockKey);
    return v ? Number(v) : 0;
  }

  async getPurchase(userId: string): Promise<UserPurchase | null> {
    const [orderId, purchasedAt] = await Promise.all([
      this.client.hget(this.purchasesKey, userId),
      this.client.hget(this.purchasedAtKey, userId),
    ]);
    if (!orderId) return null;
    return { orderId, purchasedAt: purchasedAt ?? new Date(0).toISOString() };
  }

  async reset(totalStock: number): Promise<void> {
    await this.client.del(this.stockKey, this.purchasesKey, this.purchasedAtKey);
    await this.client.set(this.stockKey, totalStock);
  }

  async close(): Promise<void> {
    await this.client.quit();
  }
}
