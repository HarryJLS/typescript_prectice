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

export interface AppOptions {
  databasePath?: string;
  externalBaseUrl?: string;
  logger?: Logger;
}

export async function buildApp(options: AppOptions = {}) {
  const config = loadConfig();
  const logger = options.logger ?? createLogger(config.logLevel);
  const app = Fastify({
    loggerInstance: logger as FastifyBaseLogger,
    requestIdHeader: false,
    logController: new LogController({ requestIdLogLabel: 'traceId', disableRequestLogging: true }),
    genReqId: request => resolveIncomingTrace(request.headers).traceId,
    bodyLimit: 1024 * 1024,
    ajv: { customOptions: { removeAdditional: false } },
  });
  installRequestContext(app);
  installErrorHandlers(app);

  const { db, client } = await openDatabase(options.databasePath ?? config.databasePath, logger);
  const background = new BackgroundTasks(logger);
  app.addHook('onClose', async () => {
    await background.drain();
    client.close();
  });
  registerUserRoutes(app, new UserService(new UserRepository(db), logger));
  registerDemoRoutes(app, { logger, background, externalBaseUrl: options.externalBaseUrl ?? config.externalBaseUrl });
  return app;
}
