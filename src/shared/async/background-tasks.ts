import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import { getTraceContext, runWithTrace } from '../trace/context.js';

// 内存后台任务演示。需要持久化、重试时，应把 context 放入消息队列元数据。
export class BackgroundTasks {
  private readonly pending = new Set<Promise<void>>();
  constructor(private readonly logger: Logger) {}

  start(task: () => Promise<void>): string {
    // 保存触发请求的上下文，HTTP 返回后任务仍使用原 traceId。
    const context = { ...getTraceContext() };
    // jobId 区分同一 trace 下的多个后台任务，不替代 traceId。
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
    // 记录仍在执行的任务供关闭流程等待，完成后移除，避免长期积累。
    this.pending.add(promise);
    void promise.then(() => this.pending.delete(promise));
    return jobId;
  }

  /** 等待当前已登记的任务完成；关闭期间应停止接收新的任务。 */
  async drain(): Promise<void> { await Promise.all(this.pending); }
}
