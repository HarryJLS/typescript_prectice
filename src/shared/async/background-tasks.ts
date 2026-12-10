import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import { getTraceContext, runWithTrace } from '../trace/context.js';

// 内存后台任务演示。需要持久化、重试时，应把 context 放入消息队列元数据。
export class BackgroundTasks {
  private readonly pending = new Set<Promise<void>>();
  constructor(private readonly logger: Logger) {}

  start(task: () => Promise<void>): string {
    const context = { ...getTraceContext() };
    const jobId = randomUUID();
    const promise = runWithTrace(context, async () => {
      try {
        this.logger.info({ jobId }, '后台任务开始');
        await task();
        this.logger.info({ jobId }, '后台任务完成');
      } catch (error) {
        // HTTP 已经返回，不能再通过 setErrorHandler 修改响应。
        this.logger.error({ err: error, jobId }, '后台任务失败');
      }
    });
    this.pending.add(promise);
    void promise.then(() => this.pending.delete(promise));
    return jobId;
  }

  async drain(): Promise<void> { await Promise.all(this.pending); }
}
