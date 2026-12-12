import type { FastifyInstance } from 'fastify';
import type { UserService } from '../services/user-service.js';

// TypeScript 类型不会校验 HTTP 输入，JSON Schema 在进入业务层前负责运行时校验。
// Fastify 的默认类型转换会把合法的路径数字转换为 number。
const idParams = {
  type: 'object', required: ['id'], additionalProperties: false,
  properties: { id: { type: 'integer', minimum: 1 } },
};
// 至少包含一个非空白字符，避免仅有空格的名称通过长度校验。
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
    // 204 响应没有正文，服务层抛出的异常仍由全局 handler 转换。
    return reply.code(204).send();
  });
}
