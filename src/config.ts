export function loadConfig() {
  // 保留端口 0，集成测试可让操作系统分配空闲端口。
  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('PORT 必须是 0 到 65535 之间的整数');
  }
  return {
    host: process.env.HOST ?? '127.0.0.1',
    port,
    logLevel: process.env.LOG_LEVEL ?? 'info',
    databasePath: process.env.DATABASE_PATH ?? './data/demo.sqlite',
    // 空字符串也视为未配置，让外部调用示例回退到本服务。
    externalBaseUrl: process.env.EXTERNAL_BASE_URL || undefined,
  };
}
