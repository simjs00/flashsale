import Fastify, { FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import { loadConfig, type AppConfig } from './config.js';
import { MemoryStore } from './store/memoryStore.js';
import { RedisStore } from './store/redisStore.js';
import type { SaleStore } from './store/index.js';
import { FlashSaleService } from './services/flashSaleService.js';
import { registerSaleRoutes } from './routes/sale.js';

export interface AppHandle {
  app: FastifyInstance;
  service: FlashSaleService;
  store: SaleStore;
  config: AppConfig;
}

export async function buildApp(overrideConfig?: Partial<AppConfig>): Promise<AppHandle> {
  const config: AppConfig = { ...loadConfig(), ...overrideConfig };

  const store: SaleStore =
    config.store.type === 'redis'
      ? await (async () => {
          const r = new RedisStore(
            config.store.redisUrl,
            config.product.id,
            config.sale.startsAt,
            config.sale.endsAt,
            config.product.totalStock,
          );
          await r.init();
          return r;
        })()
      : new MemoryStore(config.sale.startsAt, config.sale.endsAt, config.product.totalStock);

  const service = new FlashSaleService(store, config);

  const app = Fastify({
    logger: {
      level: config.logLevel,
      transport: process.env.NODE_ENV === 'production'
        ? undefined
        : { target: 'pino-pretty', options: { translateTime: 'SYS:HH:MM:ss.l', ignore: 'pid,hostname' } },
    },
    disableRequestLogging: true,
    trustProxy: true,
  });

  await app.register(cors, { origin: true });

  app.get('/healthz', async () => ({ ok: true }));
  await registerSaleRoutes(app, service);

  app.addHook('onClose', async () => {
    await store.close();
  });

  return { app, service, store, config };
}
