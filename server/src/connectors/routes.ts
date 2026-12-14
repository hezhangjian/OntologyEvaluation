import type { FastifyInstance } from 'fastify';
import { getConnector, listConnectors } from './registry.js';

const connectorIdParamsSchema = {
  type: 'object',
  required: ['connectorId'],
  properties: {
    connectorId: { type: 'string', minLength: 1, maxLength: 32 },
  },
} as const;

export async function registerConnectorRoutes(
  app: FastifyInstance,
): Promise<void> {
  app.get<{ Querystring: { limit: number; offset: number } }>(
    '/api/v1/connectors',
    {
      schema: {
        querystring: {
          type: 'object',
          properties: {
            limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
            offset: { type: 'integer', minimum: 0, default: 0 },
          },
        },
      },
    },
    async (request) =>
      listConnectors(request.query.limit, request.query.offset),
  );

  app.get<{ Params: { connectorId: string } }>(
    '/api/v1/connectors/:connectorId',
    { schema: { params: connectorIdParamsSchema } },
    async (request, reply) => {
      const connector = getConnector(request.params.connectorId);
      return (
        connector ?? reply.code(404).send({ message: 'Connector not found.' })
      );
    },
  );
}
