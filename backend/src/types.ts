export type SaleState = 'upcoming' | 'active' | 'ended' | 'sold_out';

export interface SaleStatus {
  productId: string;
  productName: string;
  state: SaleState;
  startsAt: string;
  endsAt: string;
  totalStock: number;
  remaining: number;
  serverTime: string;
}

export type ReserveOutcome =
  | { kind: 'SUCCESS'; orderId: string }
  | { kind: 'ALREADY_PURCHASED'; orderId: string }
  | { kind: 'SOLD_OUT' }
  | { kind: 'NOT_STARTED' }
  | { kind: 'ENDED' };

export interface UserPurchase {
  orderId: string;
  purchasedAt: string;
}
