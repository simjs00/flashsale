export interface AppConfig {
  port: number;
  host: string;
  logLevel: string;
  product: {
    id: string;
    name: string;
    totalStock: number;
  };
  sale: {
    startsAt: number;
    endsAt: number;
  };
  store: {
    type: 'memory' | 'redis';
    redisUrl: string;
  };
}

function num(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`Invalid numeric env value: ${value}`);
  return n;
}

function ts(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const n = Date.parse(value);
  if (Number.isNaN(n)) throw new Error(`Invalid timestamp env value: ${value}`);
  return n;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const now = Date.now();
  const defaultStart = now + 10_000;
  const defaultEnd = defaultStart + 10 * 60 * 1000;

  const storeType = (env.STORE_TYPE ?? 'memory').toLowerCase();
  if (storeType !== 'memory' && storeType !== 'redis') {
    throw new Error(`STORE_TYPE must be "memory" or "redis"; got "${storeType}"`);
  }

  return {
    port: num(env.PORT, 3001),
    host: env.HOST ?? '0.0.0.0',
    logLevel: env.LOG_LEVEL ?? 'info',
    product: {
      id: env.PRODUCT_ID ?? 'limited-edition-sneaker',
      name: env.PRODUCT_NAME ?? 'Limited Edition Sneaker',
      totalStock: num(env.TOTAL_STOCK, 1000),
    },
    sale: {
      startsAt: ts(env.SALE_STARTS_AT, defaultStart),
      endsAt: ts(env.SALE_ENDS_AT, defaultEnd),
    },
    store: {
      type: storeType,
      redisUrl: env.REDIS_URL ?? 'redis://localhost:6379',
    },
  };
}
