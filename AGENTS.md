# 项目说明

本文件适用于整个项目。该项目是使用 TypeScript、Fastify、Pino、Drizzle ORM 和 SQLite 的 Web API 示例，重点是全链路 traceId、异步任务、Worker 和全局异常处理。说明文档和代码注释优先使用中文。

## 技术与命令

- Node.js >= 22.13，npm 管理依赖，提交 `package-lock.json`。
- TypeScript 严格模式、ESM、NodeNext；源码中的相对 import 使用 `.js` 后缀。
- `npm run dev`：使用 tsx 启动开发服务。
- `npm run typecheck`：类型检查。
- `npm test`：编译并执行集成测试，包含真实 HTTP、Worker 和进程生命周期。
- `npm run build` / `npm start`：构建和启动生产 JavaScript。
- `npx tsx --test test/app.test.ts`：需要验证开发模式 Worker 时使用。
- `npm run db:generate` / `npm run db:migrate`：生成与执行数据库迁移。

命令从项目根目录运行。环境变量参考 `.env.example`，默认端口 3000，默认数据库 `./data/demo.sqlite`。

## 分层与职责

- `src/app.ts`：创建应用、组装依赖、安装全局钩子、管理资源生命周期。
- `src/server.ts`：启动、退出信号和进程级致命异常处理。
- `src/routes/`：HTTP 路由、JSON Schema 校验和响应状态；业务逻辑交给服务。
- `src/services/`：业务逻辑、业务错误转换，调用 repository 或公共工具。
- `src/repositories/`：通过 Drizzle 执行查询和事务。
- `src/db/`：数据库连接、schema 和迁移入口。
- `src/shared/`：跨业务复用的 trace、logger、HTTP 客户端、异常类型、后台任务工具。
- `src/plugins/`：Fastify 适配，包括请求上下文和全局 HTTP 异常处理。
- `src/workers/`：线程入口与调度；当前 CPU 计算属于示例，不放入公共工具层。
- `drizzle/`：版本化 SQL 迁移与快照。
- `test/`：集成测试。

业务依赖方向为 `routes → services → repositories → db`，各层按需使用 `shared`。`shared` 不反向引用 routes、services、repositories、db、plugins 或 Fastify。用户表与用户业务规则保留在业务和数据库层。框架相关封装放到 `plugins`；应用组装放到 `app.ts`。

## traceId 约定

统一使用 `src/shared/trace/context.ts` 管理上下文和 ID，不在业务模块另建 AsyncLocalStorage 实例。

```ts
import { randomUUID } from 'node:crypto';

const traceId = randomUUID().replaceAll('-', '');
```

- 新 traceId 使用 Node.js 内置 UUID v4 去横杠，得到 32 位小写十六进制字符串，不增加额外 UUID 依赖。
- 合法的 W3C version 00 `traceparent` 优先；否则使用合法 `x-trace-id`；两者缺失或非法时才生成新 ID。
- 接收的 traceId 需满足 32 位小写十六进制且不能全零，不要求上游 ID 必须来自 UUID。
- 两个 header 冲突时以合法 `traceparent` 为准；多个值的 header 数组不作为有效上下文。
- 同一链路的 traceId 保持一致；不同调用可以生成新 spanId。spanId 使用 8 字节随机数，并保留上游 trace flags。
- HTTP 响应返回 `x-trace-id` 和 `traceparent`；出站请求使用 `src/shared/http/traced-fetch.ts`，覆盖冲突的 trace header。
- 普通 Promise 与定时器继承 AsyncLocalStorage。Worker 通过 `workerData` 显式传上下文，并在工作线程调用 `runWithTrace` 恢复。
- 后台任务保存触发请求的上下文；独立任务使用 `createTraceContext` 创建新链路。消息队列应把上下文放入消息元数据。
- 全局请求钩子在根应用安装；保留 callback 风格的 `onRequest`，让 `done()` 在 `runWithTrace` 内执行，确保后续生命周期继承上下文。

## 日志与异常

- 使用 `src/shared/logger.ts` 创建 Pino logger，输出结构化 JSON；通过动态 mixin 读取当前 traceId 和 spanId。
- 使用应用注入的 logger 或 `request.log`，不使用 `console.log` 打印业务日志，不在每个模块单独创建 logger。
- 日志记录事件、状态码、耗时和必要的业务标识，避免直接记录密码、令牌、完整请求体和 SQL 参数。
- 业务异常使用 `src/shared/errors/app-error.ts` 的 `AppError`。
- HTTP 异常在 `src/plugins/error-handler.ts` 统一转换为 `{ code, message, traceId }`；未知异常只向客户端返回通用信息，在服务端记录错误堆栈。
- 404 使用统一的 not-found handler。后台任务在自己的边界捕获错误，Worker 处理 error、exit 和超时；已返回的 HTTP 响应不能再次修改。
- `uncaughtException` 和 `unhandledRejection` 记录 fatal 日志并以非零状态退出，不在致命异常后继续提供服务。
- 正常退出时等待后台任务完成，并关闭 HTTP 与数据库连接。

## 数据库与外部接口

- 使用 Drizzle 类型化 API 和参数化查询，数据库访问放在 repository 中。
- 多步骤写入按业务需要使用事务；保留数据库唯一约束，通过错误 cause 中的结构化错误码转换业务冲突。
- 修改 schema 后生成并提交迁移 SQL、journal 和 snapshot，使用迁移管理数据库演进。
- 外部调用使用 traced HTTP 客户端，保留超时、非 2xx 转换和 trace 传递。不要在路由中接受任意用户 URL 作为调用目标。
- SQLite 使用 `@libsql/client`，无需额外数据库服务。连接应在应用关闭时释放。

## 修改与验证

- 优先沿用现有分层和工具，避免重复实现 trace、logger、HTTP 客户端或异常处理。
- 修改 trace、异步上下文或框架钩子时，检查并发隔离、跨服务传递、错误响应和 Worker 上下文。
- 修改数据库行为时，检查 CRUD、唯一约束与事务回滚。
- 运行与变更相关的检查；运行时代码变更通常执行 `npm run typecheck` 和 `npm test`。开发模式线程加载变更再执行 tsx 测试。
- 优先复用已有集成测试；新增行为或回归风险时补充有意义的测试，不为单纯文件移动或文档修改添加重复测试。
- 配置、目录、接口或 trace 规则变化时同步更新 `README.md`、`.env.example` 及本文件中相关说明。
- 不提交 `node_modules/`、`dist/`、`.env`、数据库文件或日志；不覆盖用户已有的无关修改。
