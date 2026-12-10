import type { FastifyInstance } from 'fastify';
import { AppError } from '../shared/errors/app-error.js';

export function installErrorHandlers(app: FastifyInstance): void {
  app.setErrorHandler((error, request, reply) => {
    const known = error instanceof AppError;
    const validation = error instanceof Error && 'validation' in error && Boolean(error.validation);
    const suppliedStatus = error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number'
      ? error.statusCode : undefined;
    const statusCode = known ? error.statusCode : validation ? 400
      : suppliedStatus && suppliedStatus >= 400 && suppliedStatus < 500 ? suppliedStatus : 500;
    const code = known ? error.code : validation ? 'VALIDATION_ERROR'
      : statusCode < 500 ? 'BAD_REQUEST' : 'INTERNAL_ERROR';
    request.log[statusCode >= 500 ? 'error' : 'warn']({ err: error, statusCode }, '请求处理失败');
    reply.status(statusCode).send({
      code,
      message: known ? error.message : validation ? '请求参数不合法'
        : statusCode < 500 ? '请求无法处理' : '服务器内部错误',
      traceId: request.id,
    });
  });
  app.setNotFoundHandler((request, reply) => {
    reply.status(404).send({ code: 'NOT_FOUND', message: '接口不存在', traceId: request.id });
  });
}
