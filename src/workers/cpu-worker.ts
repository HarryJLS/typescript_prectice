import { parentPort, workerData } from 'node:worker_threads';
import { getTraceContext, runWithTrace, type TraceContext } from '../shared/trace/context.js';

const data = workerData as { context: TraceContext; iterations: number };
if (!parentPort) throw new Error('此模块只能作为 Worker 入口运行');

runWithTrace(data.context, () => {
  // Worker 有独立的 JS 内存，AsyncLocalStorage 不会自动跨线程传递。
  // 日志以消息发回主线程，由主线程通过统一的 Pino logger 输出。
  parentPort!.postMessage({ type: 'log', traceId: getTraceContext().traceId, message: 'Worker 开始计算' });
  let sum = 0;
  for (let i = 1; i <= data.iterations; i++) sum += i;
  parentPort!.postMessage({ type: 'result', sum, traceId: getTraceContext().traceId });
});
