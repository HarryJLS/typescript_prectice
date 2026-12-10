import pino, { type DestinationStream, type Logger } from 'pino';
import { traceStorage } from './trace/context.js';

export function createLogger(level = 'info', destination?: DestinationStream): Logger {
  return pino({
    level,
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie', 'password', 'token'],
      censor: '[REDACTED]',
    },
    serializers: { err: pino.stdSerializers.err },
    // 每次打印时读取上下文，模块级 logger 同样能关联当前请求。
    mixin() {
      const context = traceStorage.getStore();
      return context ? { traceId: context.traceId, spanId: context.spanId } : {};
    },
  }, destination);
}
