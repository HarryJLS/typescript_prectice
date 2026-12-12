import type { Logger } from 'pino';
import { AppError } from '../shared/errors/app-error.js';
import { UserRepository } from '../repositories/user-repository.js';

function isUniqueViolation(error: unknown): boolean {
  // DrizzleQueryError 包装驱动错误，沿 cause 检查结构化错误码。
  if (!(error instanceof Error)) return false;
  if ('code' in error && (error.code === 'SQLITE_CONSTRAINT_UNIQUE' || error.code === 'SQLITE_CONSTRAINT')) return true;
  return error.cause ? isUniqueViolation(error.cause) : false;
}

export class UserService {
  constructor(private readonly repository: UserRepository, private readonly logger: Logger) {}
  list() { return this.repository.list(); }
  async get(id: number) {
    const user = await this.repository.findById(id);
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', '用户不存在');
    return user;
  }
  async create(input: { name: string; email: string }) {
    try {
      const user = await this.repository.create(input);
      this.logger.info({ userId: user.id }, '创建用户成功');
      return user;
    } catch (error) {
      // 将存储层约束错误转换为业务冲突，cause 保留原始错误用于排查。
      if (isUniqueViolation(error)) throw new AppError(409, 'EMAIL_EXISTS', '邮箱已经存在', { cause: error });
      // 未识别的异常交给全局处理，避免误报为邮箱重复。
      throw error;
    }
  }
  async updateName(id: number, name: string) {
    const user = await this.repository.updateName(id, name);
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', '用户不存在');
    return user;
  }
  async remove(id: number) {
    if (!await this.repository.remove(id)) throw new AppError(404, 'USER_NOT_FOUND', '用户不存在');
  }
}
