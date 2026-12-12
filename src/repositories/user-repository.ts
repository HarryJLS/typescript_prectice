import { eq } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { users } from '../db/schema.js';

/** 只处理数据库访问；记录不存在等业务语义交给 UserService 判断。 */
export class UserRepository {
  constructor(private readonly db: Database) {}

  list() { return this.db.select().from(users).orderBy(users.id); }
  async findById(id: number) {
    const [user] = await this.db.select().from(users).where(eq(users.id, id)).limit(1);
    return user;
  }
  async create(input: { name: string; email: string }) {
    // 事务失败自动回滚；多个表操作也应放在这个事务中。
    return this.db.transaction(async tx => {
      const [user] = await tx.insert(users).values(input).returning();
      return user!;
    });
  }
  async updateName(id: number, name: string) {
    // returning 直接返回本次更新的数据；未匹配到记录时返回 undefined。
    const [user] = await this.db.update(users).set({ name }).where(eq(users.id, id)).returning();
    return user;
  }
  async remove(id: number) {
    // 根据实际删除结果判断是否存在，避免先查询再删除带来的并发竞态。
    const rows = await this.db.delete(users).where(eq(users.id, id)).returning({ id: users.id });
    return rows.length > 0;
  }
}
