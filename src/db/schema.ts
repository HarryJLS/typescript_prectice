import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  // 唯一性由数据库兜底，避免并发请求绕过业务层的预检查。
  email: text('email').notNull().unique(),
  // Drizzle 插入时由应用填充 ISO 时间；这不是数据库级 DEFAULT。
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
});

// 从 schema 推导查询和插入类型，避免手写接口与表结构产生偏差。
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
