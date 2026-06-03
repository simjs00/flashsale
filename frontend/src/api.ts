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

export type PurchaseResult =
  | { status: 'success'; orderId: string }
  | { status: 'already_purchased'; orderId: string }
  | { status: 'sold_out' }
  | { status: 'not_started' }
  | { status: 'ended' }
  | { status: 'error'; message: string };

const BASE = ''; // Vite dev proxy forwards /api/* to the backend.

export async function fetchStatus(signal?: AbortSignal): Promise<SaleStatus> {
  const res = await fetch(`${BASE}/api/sale/status`, { signal });
  if (!res.ok) throw new Error(`status request failed: ${res.status}`);
  return res.json();
}

export async function attemptPurchase(userId: string): Promise<PurchaseResult> {
  const res = await fetch(`${BASE}/api/sale/purchase`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ userId }),
  });
  const body = await res.json().catch(() => ({}));
  if (res.status === 201 || res.status === 409) return body as PurchaseResult;
  return {
    status: 'error',
    message: body?.message ?? body?.error ?? `request failed: ${res.status}`,
  };
}

export async function lookupPurchase(
  userId: string,
): Promise<{ purchased: false } | { purchased: true; orderId: string; purchasedAt: string }> {
  const res = await fetch(`${BASE}/api/sale/purchase/${encodeURIComponent(userId)}`);
  if (res.status === 404) return { purchased: false };
  if (!res.ok) throw new Error(`lookup failed: ${res.status}`);
  return res.json();
}
