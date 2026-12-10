import { setTimeout as delay } from 'node:timers/promises';
import type { Logger } from 'pino';
import { getTraceContext } from '../shared/trace/context.js';
import { runCpuWorker } from '../workers/run-worker.js';

export async function runAsyncExamples(logger: Logger) {
  logger.info('异步示例开始');
  const tasks = await Promise.all([10, 20, 5].map(async ms => {
    await delay(ms);
    const traceId = getTraceContext().traceId;
    logger.info({ delayMs: ms }, 'Promise 与定时器任务完成');
    return { delayMs: ms, traceId };
  }));
  const worker = await runCpuWorker(100_000, logger);
  return { traceId: getTraceContext().traceId, tasks, worker };
}
