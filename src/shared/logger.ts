import pino, { type DestinationStream, type Logger } from 'pino';
import { traceStorage } from './trace/context.js';

/** 默认输出到 stdout；测试可注入 destination 捕获并断言结构化日志。 */
export function createLogger(level = 'info', destination?: DestinationStream): Logger {
  return pino({
    level,
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie', 'password', 'token'],
      censor: '[REDACTED]',
    },
    // 把 Error 的 message、stack 等字段转换成可写入 JSON 的结构。
    serializers: { err: pino.stdSerializers.err },
    // 每次打印时读取上下文，模块级 logger 同样能关联当前请求。
    mixin() {
      const context = traceStorage.getStore();
      return context ? { traceId: context.traceId, spanId: context.spanId } : {};
    },
  }, destination);
}
