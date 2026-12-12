import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createLogger } from './shared/logger.js';

const config = loadConfig();
const logger = createLogger(config.logLevel);
let app: Awaited<ReturnType<typeof buildApp>> | undefined;
let shuttingDown = false;

async function shutdown(reason: string, error?: unknown) {
  if (error) process.exitCode = 1;
  // 信号和致命异常可能连续到达，关闭流程只执行一次。
  if (shuttingDown) return;
  shuttingDown = true;
  if (error) logger.fatal({ err: error, reason }, '进程发生致命异常，准备退出');
  else logger.info({ reason }, '开始关闭服务');
  // 为连接或后台任务的关闭设置上限；unref 避免该定时器独自阻止进程退出。
  const timer = setTimeout(() => process.exit(1), 10_000);
  timer.unref();
  try { await app?.close(); }
  catch (closeError) {
    logger.error({ err: closeError }, '关闭服务失败');
    process.exitCode = 1;
  } finally { clearTimeout(timer); }
  // 致命异常后不继续提供服务；日志使用 Pino 默认 stdout 输出。
  if (error) process.exit(1);
}

process.once('SIGINT', () => { void shutdown('SIGINT'); });
process.once('SIGTERM', () => { void shutdown('SIGTERM'); });
// 进程级兜底处理无法交给 HTTP error handler 的异常；捕获后退出而非恢复服务。
process.once('uncaughtException', error => { void shutdown('uncaughtException', error); });
process.once('unhandledRejection', error => { void shutdown('unhandledRejection', error); });

try {
  app = await buildApp({ logger });
  // 初始化期间收到退出信号时，只释放刚创建的资源，不再开始监听。
  if (shuttingDown) await app.close();
  else await app.listen({ host: config.host, port: config.port });
} catch (error) {
  await shutdown('startup', error);
}
