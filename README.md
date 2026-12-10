# Fastify + TypeScript 全链路日志示例

使用 Fastify 5、Pino、AsyncLocalStorage、Worker Threads、Drizzle ORM 和 SQLite。SQLite 通过 `@libsql/client` 访问，不需要单独启动数据库。Node.js 要求 **22.13 或以上**。

## 启动

```bash
npm install
cp .env.example .env
npm run dev
```

默认监听 `127.0.0.1:3000`。首次启动会创建 `data/demo.sqlite` 并执行 `drizzle/` 中的版本化迁移。

```bash
npm run typecheck
npm test
npm run build
npm start
```

`npm test` 编译并测试生产 JavaScript，包括真实 HTTP 跨服务调用和 Worker。也可以用 `npx tsx --test test/app.test.ts` 验证开发模式的 TypeScript Worker。

## 项目结构

```text
src/
  app.ts                         应用组装、依赖注入、资源生命周期
  server.ts                      启动、退出信号、进程级异常
  config.ts                      环境配置
  shared/                        公共工具层，不依赖路由、业务服务或 Fastify
    trace/context.ts             trace 解析、生成与 AsyncLocalStorage
    logger.ts                    Pino 动态 trace 绑定和敏感字段脱敏
    http/traced-fetch.ts          自动携带 trace 的外部 HTTP 客户端
    errors/app-error.ts           共享业务异常类型
    async/background-tasks.ts    后台任务、上下文恢复和异常捕获
  plugins/                       Fastify 框架适配层
    request-context.ts           全局请求上下文及请求日志钩子
    error-handler.ts             全局 HTTP 异常与 404 处理
  routes/users.ts                参数校验、HTTP 路由
  routes/demo.ts                 链路、异步和异常示例路由
  services/user-service.ts       业务处理、唯一约束异常转换
  services/async-service.ts      Promise、定时器、Worker 示例
  repositories/user-repository.ts Drizzle CRUD 与事务
  db/schema.ts                  表结构与推导类型
  db/client.ts                  SQLite 连接、迁移、查询日志
  db/migrate.ts                 独立迁移入口
  workers/cpu-worker.ts          独立线程恢复上下文并执行 CPU 计算
  workers/run-worker.ts         主线程调度、超时、退出和错误处理
drizzle/                        已提交的 SQL 迁移及快照
test/app.test.ts                集成测试
test/server.test.ts             真实进程启动、正常关闭与致命异常测试
```

依赖方向为 `routes → services → repositories → db`，各层按需使用 `shared`。`plugins` 负责将公共能力接入 Fastify，`app.ts` 负责组装。`shared` 不反向引用业务层，也不放用户表、用户业务规则或特定 CPU 计算示例；只有通用、可跨业务复用的能力才放进去。当前是项目内公共工具层，需要跨项目使用时可以再提取为独立 npm 包。

## traceId 的规则

生成方法为 Node.js 内置的 `crypto.randomUUID().replaceAll('-', '')`：生成 UUID v4 并移除横杠，得到 32 位小写十六进制字符串，无需安装额外 UUID 库。`spanId` 使用 `randomBytes(8)` 生成。只有请求缺少合法的上游 traceId 时才创建新的 traceId。

每个请求使用一个 traceId，HTTP 响应同时返回 `x-trace-id` 和 `traceparent`，业务日志、数据库日志、异步任务、Worker 和外部 HTTP 请求均关联这个 traceId。

1. 优先读取合法的 W3C `traceparent`，保留其中的 traceId 和 trace flags；进入服务后生成新的 spanId。
2. 没有合法 `traceparent` 时读取 `x-trace-id`。本示例要求 **32 位小写十六进制且不能全零**，与 W3C 的 traceId 格式保持一致。
3. 两者均无效或缺失时生成新的 traceId。重复 header 数组不作为有效上下文。
4. 两个 header 冲突时以合法 `traceparent` 为准，响应和后续调用统一使用它的 traceId。
5. 出站客户端覆盖调用方提供的 trace header，传递相同 traceId，并为出站请求创建新 spanId。spanId 会变化，traceId 保持一致。

```bash
curl -i http://127.0.0.1:3000/health \
  -H 'x-trace-id: 0123456789abcdef0123456789abcdef'

curl -i http://127.0.0.1:3000/demo/external \
  -H 'traceparent: 00-0123456789abcdef0123456789abcdef-0123456789abcdef-01'
```

未配置 `EXTERNAL_BASE_URL` 时，`/demo/external` 通过真实 HTTP 调用本服务的 `/demo/echo`。返回示例：

```json
{
  "traceId": "0123456789abcdef0123456789abcdef",
  "upstream": { "traceId": "0123456789abcdef0123456789abcdef" }
}
```

也可以启动第二个实例验证跨服务链路：

```bash
# 终端 1：服务 B
PORT=3001 DATABASE_PATH=./data/service-b.sqlite npm run dev

# 终端 2：服务 A，调用 B 的 /demo/echo
PORT=3000 EXTERNAL_BASE_URL=http://127.0.0.1:3001 npm run dev

# 终端 3
curl http://127.0.0.1:3000/demo/external \
  -H 'x-trace-id: 0123456789abcdef0123456789abcdef'
```

接入自己的接口时修改 `/demo/external` 的目标路径，并统一通过 `tracedFetchJson` 发出请求。客户端包含 5 秒总超时和非 2xx 错误转换，禁止自动跟随重定向。对端服务也需要接收、记录并继续传递 trace header，才能形成完整链路；当前服务不能强制第三方遵守协议。本示例实现日志关联与上下文传递，没有接入 OpenTelemetry 的 span 导出、存储或可视化系统。

## 异步任务与线程

```bash
curl http://127.0.0.1:3000/demo/async \
  -H 'x-trace-id: 0123456789abcdef0123456789abcdef'

curl -i -X POST http://127.0.0.1:3000/demo/background \
  -H 'content-type: application/json' \
  -H 'x-trace-id: 0123456789abcdef0123456789abcdef' \
  -d '{"fail":true}'
```

`/demo/async` 使用 `Promise.all`、`timers/promises` 定时器和 Worker 计算。返回的所有 task 和 worker 都带同一个 traceId。Promise、定时器等普通异步操作自动继承 AsyncLocalStorage；Worker 有独立内存，需要通过 `workerData` 显式传入上下文，然后在线程中重新 `runWithTrace`。主线程收到 Worker 日志消息后通过 Pino 统一打印。

`/demo/background` 返回 202 后继续执行任务，保存触发请求的上下文。后台任务失败会记录带 traceId 和 jobId 的错误日志，不产生未处理的 Promise rejection；关闭应用时等待已启动任务完成。这里是内存任务示例，进程崩溃会丢失任务。实际消息队列应将上下文放入消息元数据，消费者提取后使用 `runWithTrace` 恢复上下文。

独立定时任务没有上游请求时，可主动创建上下文：

```ts
import { createTraceContext, runWithTrace } from './shared/trace/context.js';

await runWithTrace(createTraceContext(), async () => {
  // 此处的日志和 tracedFetchJson 共享新生成的 traceId。
});
```

## Drizzle 数据访问

```bash
curl -i -X POST http://127.0.0.1:3000/users \
  -H 'content-type: application/json' \
  -H 'x-trace-id: 0123456789abcdef0123456789abcdef' \
  -d '{"name":"张三","email":"zhangsan@example.com"}'

curl http://127.0.0.1:3000/users
curl http://127.0.0.1:3000/users/1
curl -X PATCH http://127.0.0.1:3000/users/1 \
  -H 'content-type: application/json' -d '{"name":"李四"}'
curl -i -X DELETE http://127.0.0.1:3000/users/1
```

包含查询列表、按 ID 查询、事务创建、更新和删除。重复邮箱返回 409，用户不存在返回 404，非法请求返回 400。事务失败自动回滚。修改 `src/db/schema.ts` 后：

```bash
npm run db:generate
npm run db:migrate
```

迁移文件应随代码一起提交。生产环境建议在部署阶段运行迁移，按部署架构决定是否保留应用启动时的自动迁移。设置 `LOG_LEVEL=debug` 可以看到 SQL 查询日志及 traceId，查询参数不会写入日志。

## 日志与全局异常

Pino 默认向 stdout 输出 JSON。`createLogger` 的 `mixin` 每次打印时从 AsyncLocalStorage 读取 traceId 和 spanId，因此无需在每层手动传 logger 或 traceId。`request.log` 也绑定同一 traceId。请求日志包括耗时和状态码；不要把密码、令牌、整个业务请求体直接写入日志。

```bash
curl -i http://127.0.0.1:3000/demo/error \
  -H 'x-trace-id: 0123456789abcdef0123456789abcdef'
```

HTTP 异常由 `setErrorHandler` 统一处理，返回：

```json
{
  "code": "INTERNAL_ERROR",
  "message": "服务器内部错误",
  "traceId": "0123456789abcdef0123456789abcdef"
}
```

业务异常使用 `AppError`；未知异常在日志中记录堆栈，对客户端隐藏内部信息。路由 404 单独统一处理。后台任务和 Worker 在各自边界捕获错误，因为已经返回的 HTTP 响应无法再次修改。`uncaughtException` 和 `unhandledRejection` 作为进程级最后防线，打印 fatal 日志、关闭服务并以非零状态退出；`SIGINT`/`SIGTERM` 正常关闭 HTTP、后台任务和数据库。关闭超时为 10 秒。

依赖通过 `package-lock.json` 锁定。`overrides` 将 drizzle-kit 间接依赖的旧版 esbuild 更新到兼容的修复版本，并通过迁移生成和测试验证。
