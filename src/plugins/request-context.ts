import type { FastifyInstance } from 'fastify';
import { formatTraceparent, resolveIncomingTrace, runWithTrace, type TraceContext } from '../shared/trace/context.js';

declare module 'fastify' {
  interface FastifyRequest {
    traceContext: TraceContext | null;
    startedAt: number;
  }
}

// 在根应用安装，让全部路由共享钩子；公共 trace 工具无需依赖 Fastify。
export function installRequestContext(app: FastifyInstance): void {
  app.decorateRequest('traceContext', null);
  app.decorateRequest('startedAt', 0);

  // callback 风格确保后续 Fastify 生命周期在 ALS.run 的上下文里继续执行。
  app.addHook('onRequest', (request, reply, done) => {
    const incoming = resolveIncomingTrace(request.headers);
    const context = { ...incoming, traceId: request.id };
    request.traceContext = context;
    request.startedAt = performance.now();
    runWithTrace(context, () => {
      reply.header('x-trace-id', context.traceId);
      reply.header('traceparent', formatTraceparent(context));
      request.log.info({ method: request.method, path: request.routeOptions.url ?? request.url.split('?')[0] }, '收到请求');
      done();
    });
  });
  app.addHook('onResponse', (request, reply, done) => {
    runWithTrace(request.traceContext!, () => {
      request.log.info({ statusCode: reply.statusCode, durationMs: performance.now() - request.startedAt }, '请求完成');
      done();
    });
  });
}
