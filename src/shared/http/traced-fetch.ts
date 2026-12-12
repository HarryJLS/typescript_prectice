import type { Logger } from 'pino';
import { AppError } from '../errors/app-error.js';
import { formatTraceparent, getTraceContext, newSpanId } from '../trace/context.js';

/** 在现有 trace 上下文中调用 JSON 接口；T 是静态类型，不替代响应的运行时校验。 */
export async function tracedFetchJson<T>(url: URL, logger: Logger, init: RequestInit = {}): Promise<T> {
  const context = getTraceContext();
  const headers = new Headers(init.headers);
  // 覆盖调用方传入的 trace header，避免同一请求被意外改成另一个 trace。
  headers.set('x-trace-id', context.traceId);
  // 出站调用创建自己的 span，但整条链路的 traceId 和 trace flags 保持不变。
  headers.set('traceparent', formatTraceparent({ ...context, spanId: newSpanId() }));
  const started = performance.now();
  // 不记录查询参数或请求体，防止泄露密钥和个人数据。
  const target = `${url.origin}${url.pathname}`;
  logger.info({ target, method: init.method ?? 'GET' }, '开始调用外部接口');
  try {
    const response = await fetch(url, {
      ...init,
      headers,
      // 避免自动跳转把 trace header 带到未经调用方指定的目标地址。
      redirect: 'error',
      // 同时尊重调用方取消信号和客户端 5 秒超时，超时也覆盖后续响应体读取。
      signal: init.signal
        ? AbortSignal.any([init.signal, AbortSignal.timeout(5000)])
        : AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      // 不读取上游错误正文，主动取消响应体，避免继续接收无用数据。
      await response.body?.cancel();
      throw new AppError(502, 'UPSTREAM_ERROR', '外部接口返回错误');
    }
    const body = await response.json() as T;
    logger.info({ target, statusCode: response.status, durationMs: performance.now() - started }, '外部接口调用完成');
    return body;
  } catch (error) {
    logger.error({ err: error, target, durationMs: performance.now() - started }, '外部接口调用失败');
    // 保留上游状态错误；网络、超时和 JSON 解析错误统一转成可公开的 502。
    if (error instanceof AppError) throw error;
    throw new AppError(502, 'UPSTREAM_UNAVAILABLE', '外部接口不可用', { cause: error });
  }
}
