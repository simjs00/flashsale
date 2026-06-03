import { buildApp } from './app.js';

async function main() {
  const { app, config } = await buildApp();

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  try {
    await app.listen({ port: config.port, host: config.host });
    app.log.info(
      {
        product: config.product,
        startsAt: new Date(config.sale.startsAt).toISOString(),
        endsAt: new Date(config.sale.endsAt).toISOString(),
        store: config.store.type,
      },
      'flash sale server ready',
    );
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

main();
