import { setTimeout as delay } from 'node:timers/promises';
import type { Logger } from 'pino';
import { getTraceContext } from '../shared/trace/context.js';
import { runCpuWorker } from '../workers/run-worker.js';

export async function runAsyncExamples(logger: Logger) {
  logger.info('异步示例开始');
  // 并发 Promise 和定时器自动继承当前上下文，无需给每个任务手工传 traceId。
  const tasks = await Promise.all([10, 20, 5].map(async ms => {
    await delay(ms);
    const traceId = getTraceContext().traceId;
    logger.info({ delayMs: ms }, 'Promise 与定时器任务完成');
    return { delayMs: ms, traceId };
  }));
  // CPU 计算移到 Worker；线程上下文由 runCpuWorker 显式传递并恢复。
  const worker = await runCpuWorker(100_000, logger);
  return { traceId: getTraceContext().traceId, tasks, worker };
}
