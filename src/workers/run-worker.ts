import { Worker } from 'node:worker_threads';
import type { Logger } from 'pino';
import { getTraceContext, runWithTrace } from '../shared/trace/context.js';

export interface WorkerResult { sum: number; traceId: string }

export function runCpuWorker(iterations: number, logger: Logger): Promise<WorkerResult> {
  const context = { ...getTraceContext() };
  const sourceMode = import.meta.url.endsWith('.ts');
  const entry = new URL(sourceMode ? './cpu-worker.ts' : './cpu-worker.js', import.meta.url);
  // 开发模式通过 tsx 的公开 API 加载 TS，生产直接执行编译后的 JS。
  const worker = sourceMode
    ? new Worker(`import('tsx/esm/api').then(({ tsImport }) => tsImport(${JSON.stringify(entry.href)}, ${JSON.stringify(import.meta.url)}))`, {
      eval: true, workerData: { context, iterations }, execArgv: [],
    })
    : new Worker(entry, { workerData: { context, iterations }, execArgv: [] });

  return new Promise((resolve, reject) => {
    let result: WorkerResult | undefined;
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else if (result) resolve(result);
      else reject(new Error('Worker 退出但没有返回结果'));
    };
    const timer = setTimeout(() => {
      finish(new Error('Worker 执行超时'));
      void worker.terminate();
    }, 5000);
    worker.on('message', message => runWithTrace(context, () => {
      if (message.type === 'log') logger.info({ workerTraceId: message.traceId }, message.message);
      else if (message.type === 'result') result = { sum: message.sum, traceId: message.traceId };
    }));
    worker.once('error', finish);
    // 收到结果后等线程退出，确保没有遗留 Worker。
    worker.once('exit', code => finish(code === 0 ? undefined : new Error(`Worker 异常退出: ${code}`)));
  });
}
