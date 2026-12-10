import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes, randomUUID } from 'node:crypto';

export interface TraceContext {
  traceId: string;
  spanId: string;
  traceFlags: string;
}

// 公共上下文能力，不依赖 Fastify 或业务模块。
export const traceStorage = new AsyncLocalStorage<TraceContext>();
export const newTraceId = () => randomUUID().replaceAll('-', '');
export const newSpanId = () => randomBytes(8).toString('hex');

function isTraceId(value: string): boolean {
  return /^[0-9a-f]{32}$/.test(value) && !/^0+$/.test(value);
}

// 仅接受 W3C version 00；多个值、非法字符、全零 ID 都不作为有效上下文。
export function resolveIncomingTrace(headers: Record<string, string | string[] | undefined>): TraceContext {
  const parent = headers.traceparent;
  const match = typeof parent === 'string'
    ? /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/.exec(parent)
    : null;
  if (match && isTraceId(match[1]!) && !/^0+$/.test(match[2]!)) {
    return { traceId: match[1]!, spanId: newSpanId(), traceFlags: match[3]! };
  }
  const incoming = headers['x-trace-id'];
  return {
    traceId: typeof incoming === 'string' && isTraceId(incoming) ? incoming : newTraceId(),
    spanId: newSpanId(),
    traceFlags: '01',
  };
}

export function getTraceContext(): TraceContext {
  const context = traceStorage.getStore();
  if (!context) throw new Error('当前任务没有 trace 上下文，请使用 runWithTrace');
  return context;
}

export function runWithTrace<T>(context: TraceContext, fn: () => T): T {
  return traceStorage.run(context, fn);
}

export function formatTraceparent(context: TraceContext): string {
  return `00-${context.traceId}-${context.spanId}-${context.traceFlags}`;
}

export function createTraceContext(): TraceContext {
  return { traceId: newTraceId(), spanId: newSpanId(), traceFlags: '01' };
}
