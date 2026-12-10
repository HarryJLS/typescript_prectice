import { setTimeout as delay } from 'node:timers/promises';
import type { FastifyInstance } from 'fastify';
import type { Logger } from 'pino';
import { runAsyncExamples } from '../services/async-service.js';
import type { BackgroundTasks } from '../shared/async/background-tasks.js';
import { tracedFetchJson } from '../shared/http/traced-fetch.js';
import { getTraceContext } from '../shared/trace/context.js';

export function registerDemoRoutes(app: FastifyInstance, options: {
  logger: Logger;
  background: BackgroundTasks;
  externalBaseUrl?: string;
}): void {
  const { logger, background } = options;
  app.get('/health', async () => ({ status: 'ok', traceId: getTraceContext().traceId }));
  app.get('/demo/echo', async () => ({ traceId: getTraceContext().traceId }));
  app.get('/demo/async', async () => runAsyncExamples(logger));
  app.post<{ Body: { fail?: boolean } }>('/demo/background', {
    schema: { body: { type: 'object', additionalProperties: false, properties: { fail: { type: 'boolean' } } } },
  }, async (request, reply) => {
    const fail = request.body.fail;
    const jobId = background.start(async () => {
      await delay(30);
      logger.info('后台异步操作执行中');
      if (fail) throw new Error('后台任务示例异常');
    });
    return reply.code(202).send({ jobId, traceId: getTraceContext().traceId });
  });
  app.get('/demo/error', async () => { throw new Error('示例内部异常：此内容不能出现在 HTTP 响应里'); });
  app.get('/demo/external', async () => {
    const base = options.externalBaseUrl ?? app.listeningOrigin;
    if (!base) throw new Error('请先启动 HTTP 服务或配置 EXTERNAL_BASE_URL');
    const upstream = await tracedFetchJson<{ traceId: string }>(new URL('/demo/echo', base), logger);
    return { traceId: getTraceContext().traceId, upstream };
  });
}
