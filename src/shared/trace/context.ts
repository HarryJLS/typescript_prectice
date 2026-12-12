import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes, randomUUID } from 'node:crypto';

export interface TraceContext {
  /** 整条调用链共享的标识，跨服务和线程传递时保持不变。 */
  traceId: string;
  /** 当前调用节点的标识，进入服务或发起外部调用时可重新生成。 */
  spanId: string;
  /** W3C trace flags，仅作为链路元数据传递，不控制本项目的日志级别。 */
  traceFlags: string;
}

// 公共上下文能力，不依赖 Fastify 或业务模块。
export const traceStorage = new AsyncLocalStorage<TraceContext>();
// UUID v4 去横杠后符合 32 位十六进制 traceId 格式，且不需要额外 UUID 库。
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
    // 合法 traceparent 优先：沿用 traceId 和 flags，创建本服务的新 spanId。
    return { traceId: match[1]!, spanId: newSpanId(), traceFlags: match[3]! };
  }
  // 缺少合法 traceparent 才回退到 x-trace-id；仍无有效 ID 时创建新链路。
  const incoming = headers['x-trace-id'];
  return {
    traceId: typeof incoming === 'string' && isTraceId(incoming) ? incoming : newTraceId(),
    spanId: newSpanId(),
    traceFlags: '01',
  };
}

export function getTraceContext(): TraceContext {
  const context = traceStorage.getStore();
  // 不在这里偷偷生成新 ID，否则遗漏上下文的代码会把一条链路拆成多条。
  if (!context) throw new Error('当前任务没有 trace 上下文，请使用 runWithTrace');
  return context;
}

/** 让回调及其创建的异步操作继承上下文，回调外仍保留原有上下文。 */
export function runWithTrace<T>(context: TraceContext, fn: () => T): T {
  return traceStorage.run(context, fn);
}

export function formatTraceparent(context: TraceContext): string {
  // W3C version 00 格式：版本号-链路 ID-节点 ID-标志位。
  return `00-${context.traceId}-${context.spanId}-${context.traceFlags}`;
}

/** 用于没有上游请求的独立任务；请求内应优先复用 getTraceContext。 */
export function createTraceContext(): TraceContext {
  return { traceId: newTraceId(), spanId: newSpanId(), traceFlags: '01' };
}
