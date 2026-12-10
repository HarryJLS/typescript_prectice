export function loadConfig() {
  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('PORT 必须是 0 到 65535 之间的整数');
  }
  return {
    host: process.env.HOST ?? '127.0.0.1',
    port,
    logLevel: process.env.LOG_LEVEL ?? 'info',
    databasePath: process.env.DATABASE_PATH ?? './data/demo.sqlite',
    externalBaseUrl: process.env.EXTERNAL_BASE_URL || undefined,
  };
}
