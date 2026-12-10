import type { FastifyInstance } from 'fastify';
import type { UserService } from '../services/user-service.js';

const idParams = {
  type: 'object', required: ['id'], additionalProperties: false,
  properties: { id: { type: 'integer', minimum: 1 } },
};
const name = { type: 'string', minLength: 1, maxLength: 100, pattern: '\\S' };

export function registerUserRoutes(app: FastifyInstance, service: UserService) {
  app.get('/users', async () => ({ data: await service.list() }));
  app.get<{ Params: { id: number } }>('/users/:id', { schema: { params: idParams } }, async request => ({
    data: await service.get(request.params.id),
  }));
  app.post<{ Body: { name: string; email: string } }>('/users', {
    schema: { body: {
      type: 'object', required: ['name', 'email'], additionalProperties: false,
      properties: { name, email: { type: 'string', format: 'email', maxLength: 254 } },
    } },
  }, async (request, reply) => {
    const user = await service.create(request.body);
    return reply.code(201).send({ data: user });
  });
  app.patch<{ Params: { id: number }; Body: { name: string } }>('/users/:id', {
    schema: { params: idParams, body: {
      type: 'object', required: ['name'], additionalProperties: false, properties: { name },
    } },
  }, async request => ({ data: await service.updateName(request.params.id, request.body.name) }));
  app.delete<{ Params: { id: number } }>('/users/:id', { schema: { params: idParams } }, async (request, reply) => {
    await service.remove(request.params.id);
    return reply.code(204).send();
  });
}
