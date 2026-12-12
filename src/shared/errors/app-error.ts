// 共享异常类型；由 HTTP、后台任务等各自的边界决定如何处理。
export class AppError extends Error {
  constructor(
    // HTTP 适配层使用状态码，客户端通过稳定的 code 识别具体业务错误。
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    options?: ErrorOptions,
  ) {
    // options.cause 保留原始错误供日志排查，HTTP 响应只公开 message 和 code。
    super(message, options);
    this.name = 'AppError';
  }
}
