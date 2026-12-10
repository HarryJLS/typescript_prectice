import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import type { Logger } from 'pino';
import * as schema from './schema.js';

export async function openDatabase(path: string, logger: Logger) {
  if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
  const client = createClient({ url: path === ':memory:' ? 'file::memory:' : `file:${resolve(path)}` });
  const db = drizzle(client, {
    schema,
    logger: { logQuery(query) { logger.debug({ query }, '执行数据库查询'); } },
  });
  try {
    // 版本化迁移；不使用运行时 CREATE TABLE IF NOT EXISTS 代替迁移。
    await migrate(db, { migrationsFolder: resolve('drizzle') });
    return { client, db };
  } catch (error) {
    client.close();
    throw error;
  }
}

export type Database = Awaited<ReturnType<typeof openDatabase>>['db'];
