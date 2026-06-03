import type { FastifyInstance } from 'fastify';
import { FlashSaleService, isValidUserId } from '../services/flashSaleService.js';

export async function registerSaleRoutes(app: FastifyInstance, service: FlashSaleService) {
  app.get('/api/sale/status', async () => service.getStatus());

  app.get<{ Params: { userId: string } }>(
    '/api/sale/purchase/:userId',
    async (req, reply) => {
      const { userId } = req.params;
      if (!isValidUserId(userId)) {
        return reply.code(400).send({ error: 'invalid_user_id' });
      }
      const purchase = await service.getUserPurchase(userId);
      if (!purchase) return reply.code(404).send({ purchased: false });
      return { purchased: true, ...purchase };
    },
  );

  app.post<{ Body: { userId?: unknown } }>(
    '/api/sale/purchase',
    async (req, reply) => {
      const userId = (req.body ?? {}).userId;
      if (!isValidUserId(userId)) {
        return reply.code(400).send({
          error: 'invalid_user_id',
          message: 'userId must be 1-128 chars of [A-Za-z0-9._@+-]',
        });
      }

      const outcome = await service.purchase(userId);
      switch (outcome.kind) {
        case 'SUCCESS':
          return reply.code(201).send({ status: 'success', orderId: outcome.orderId });
        case 'ALREADY_PURCHASED':
          return reply.code(409).send({ status: 'already_purchased', orderId: outcome.orderId });
        case 'SOLD_OUT':
          return reply.code(409).send({ status: 'sold_out' });
        case 'NOT_STARTED':
          return reply.code(409).send({ status: 'not_started' });
        case 'ENDED':
          return reply.code(409).send({ status: 'ended' });
      }
    },
  );
}
