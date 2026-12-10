import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createLogger } from './shared/logger.js';

const config = loadConfig();
const logger = createLogger(config.logLevel);
let app: Awaited<ReturnType<typeof buildApp>> | undefined;
let shuttingDown = false;

async function shutdown(reason: string, error?: unknown) {
  if (error) process.exitCode = 1;
  if (shuttingDown) return;
  shuttingDown = true;
  if (error) logger.fatal({ err: error, reason }, '进程发生致命异常，准备退出');
  else logger.info({ reason }, '开始关闭服务');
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
process.once('uncaughtException', error => { void shutdown('uncaughtException', error); });
process.once('unhandledRejection', error => { void shutdown('unhandledRejection', error); });

try {
  app = await buildApp({ logger });
  if (shuttingDown) await app.close();
  else await app.listen({ host: config.host, port: config.port });
} catch (error) {
  await shutdown('startup', error);
}
