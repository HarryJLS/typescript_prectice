import Fastify, { LogController, type FastifyBaseLogger } from 'fastify';
import type { Logger } from 'pino';
import { loadConfig } from './config.js';
import { openDatabase } from './db/client.js';
import { installErrorHandlers } from './plugins/error-handler.js';
import { installRequestContext } from './plugins/request-context.js';
import { createLogger } from './shared/logger.js';
import { resolveIncomingTrace } from './shared/trace/context.js';
import { UserRepository } from './repositories/user-repository.js';
import { registerUserRoutes } from './routes/users.js';
import { registerDemoRoutes } from './routes/demo.js';
import { UserService } from './services/user-service.js';
import { BackgroundTasks } from './shared/async/background-tasks.js';

// 允许测试注入内存数据库和日志输出，生产环境默认读取环境配置。
export interface AppOptions {
  databasePath?: string;
  externalBaseUrl?: string;
  logger?: Logger;
}

/** 只负责组装应用；监听端口交给 server.ts，测试可直接使用 app.inject。 */
export async function buildApp(options: AppOptions = {}) {
  const config = loadConfig();
  const logger = options.logger ?? createLogger(config.logLevel);
  const app = Fastify({
    loggerInstance: logger as FastifyBaseLogger,
    // 禁用 Fastify 默认的 ID header 读取，统一由我们的规则校验上游 trace。
    requestIdHeader: false,
    // 请求日志由全局钩子打印；request.log 的绑定字段统一命名为 traceId。
    logController: new LogController({ requestIdLogLabel: 'traceId', disableRequestLogging: true }),
    genReqId: request => resolveIncomingTrace(request.headers).traceId,
    bodyLimit: 1024 * 1024,
    // 配合路由的 additionalProperties: false 拒绝多余字段，而不是静默删除。
    ajv: { customOptions: { removeAdditional: false } },
  });
  // 在根应用上安装，保证所有路由都经过上下文与异常处理。
  installRequestContext(app);
  installErrorHandlers(app);

  const { db, client } = await openDatabase(options.databasePath ?? config.databasePath, logger);
  const background = new BackgroundTasks(logger);
  app.addHook('onClose', async () => {
    // 后台任务可能还需要数据库，先等任务结束再释放连接。
    await background.drain();
    client.close();
  });
  registerUserRoutes(app, new UserService(new UserRepository(db), logger));
  registerDemoRoutes(app, { logger, background, externalBaseUrl: options.externalBaseUrl ?? config.externalBaseUrl });
  return app;
}
