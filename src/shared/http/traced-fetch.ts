import type { Logger } from 'pino';
import { AppError } from '../errors/app-error.js';
import { formatTraceparent, getTraceContext, newSpanId } from '../trace/context.js';

export async function tracedFetchJson<T>(url: URL, logger: Logger, init: RequestInit = {}): Promise<T> {
  const context = getTraceContext();
  const headers = new Headers(init.headers);
  // 覆盖调用方传入的 trace header，避免同一请求被意外改成另一个 trace。
  headers.set('x-trace-id', context.traceId);
  headers.set('traceparent', formatTraceparent({ ...context, spanId: newSpanId() }));
  const started = performance.now();
  // 不记录查询参数或请求体，防止泄露密钥和个人数据。
  const target = `${url.origin}${url.pathname}`;
  logger.info({ target, method: init.method ?? 'GET' }, '开始调用外部接口');
  try {
    const response = await fetch(url, {
      ...init,
      headers,
      redirect: 'error',
      signal: init.signal
        ? AbortSignal.any([init.signal, AbortSignal.timeout(5000)])
        : AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new AppError(502, 'UPSTREAM_ERROR', '外部接口返回错误');
    }
    const body = await response.json() as T;
    logger.info({ target, statusCode: response.status, durationMs: performance.now() - started }, '外部接口调用完成');
    return body;
  } catch (error) {
    logger.error({ err: error, target, durationMs: performance.now() - started }, '外部接口调用失败');
    if (error instanceof AppError) throw error;
    throw new AppError(502, 'UPSTREAM_UNAVAILABLE', '外部接口不可用', { cause: error });
  }
}
