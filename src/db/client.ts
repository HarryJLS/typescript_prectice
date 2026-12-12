import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import type { Logger } from 'pino';
import * as schema from './schema.js';

/** 创建数据库并执行迁移；成功后的连接由调用方在应用关闭时释放。 */
export async function openDatabase(path: string, logger: Logger) {
  // 内存数据库用于测试隔离，文件数据库需要先创建父目录。
  if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
  const client = createClient({ url: path === ':memory:' ? 'file::memory:' : `file:${resolve(path)}` });
  const db = drizzle(client, {
    schema,
    // 复用注入的 logger 关联当前 trace，只记录 SQL 模板，不记录绑定参数。
    logger: { logQuery(query) { logger.debug({ query }, '执行数据库查询'); } },
  });
  try {
    // 版本化迁移；不使用运行时 CREATE TABLE IF NOT EXISTS 代替迁移。
    await migrate(db, { migrationsFolder: resolve('drizzle') });
    return { client, db };
  } catch (error) {
    // 初始化失败时 app 尚未获得连接，必须在此处释放，避免资源泄漏。
    client.close();
    throw error;
  }
}

export type Database = Awaited<ReturnType<typeof openDatabase>>['db'];
