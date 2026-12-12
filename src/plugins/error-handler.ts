import type { FastifyInstance } from 'fastify';
import { AppError } from '../shared/errors/app-error.js';

/** 统一 HTTP 错误格式；后台任务和 Worker 的异常由各自执行边界处理。 */
export function installErrorHandlers(app: FastifyInstance): void {
  app.setErrorHandler((error, request, reply) => {
    const known = error instanceof AppError;
    const validation = error instanceof Error && 'validation' in error && Boolean(error.validation);
    const suppliedStatus = error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number'
      ? error.statusCode : undefined;
    // 业务异常保留明确的状态码，校验错误返回 400，其余未知错误统一归为 500。
    // 框架提供的 4xx 状态仍然保留，例如请求体过大或 JSON 解析失败。
    const statusCode = known ? error.statusCode : validation ? 400
      : suppliedStatus && suppliedStatus >= 400 && suppliedStatus < 500 ? suppliedStatus : 500;
    const code = known ? error.code : validation ? 'VALIDATION_ERROR'
      : statusCode < 500 ? 'BAD_REQUEST' : 'INTERNAL_ERROR';
    // 完整错误留在服务端日志；只向客户端公开业务异常消息，隐藏内部堆栈。
    request.log[statusCode >= 500 ? 'error' : 'warn']({ err: error, statusCode }, '请求处理失败');
    reply.status(statusCode).send({
      code,
      message: known ? error.message : validation ? '请求参数不合法'
        : statusCode < 500 ? '请求无法处理' : '服务器内部错误',
      traceId: request.id,
    });
  });
  // 未匹配路由不会通过抛异常触发 setErrorHandler，需要单独统一 404 格式。
  app.setNotFoundHandler((request, reply) => {
    reply.status(404).send({ code: 'NOT_FOUND', message: '接口不存在', traceId: request.id });
  });
}
