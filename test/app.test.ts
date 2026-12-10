import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import test from 'node:test';
import { buildApp } from '../src/app.js';
import { createLogger } from '../src/shared/logger.js';
import { createTraceContext, getTraceContext, resolveIncomingTrace, runWithTrace, traceStorage } from '../src/shared/trace/context.js';

const traceId = '0123456789abcdef0123456789abcdef';
const parentSpan = '0123456789abcdef';
const silentLogger = createLogger('silent');

test('trace header 校验、W3C 优先级与本地上下文恢复', () => {
  assert.equal(resolveIncomingTrace({ 'x-trace-id': traceId }).traceId, traceId);
  const context = resolveIncomingTrace({
    traceparent: `00-${traceId}-${parentSpan}-00`, 'x-trace-id': 'a'.repeat(32),
  });
  assert.equal(context.traceId, traceId);
  assert.equal(context.traceFlags, '00');
  assert.notEqual(context.spanId, parentSpan);
  for (const headers of [
    { 'x-trace-id': '0'.repeat(32) }, { 'x-trace-id': 'bad\r\nvalue' },
    { 'x-trace-id': [traceId, traceId] }, { traceparent: `00-${traceId}-${'0'.repeat(16)}-01` },
  ]) assert.match(resolveIncomingTrace(headers).traceId, /^[0-9a-f]{32}$/);
  runWithTrace(createTraceContext(), () => assert.ok(getTraceContext().traceId));
  assert.equal(traceStorage.getStore(), undefined);
  assert.throws(() => getTraceContext(), /没有 trace/);
});

test('无传入 trace 时生成 ID；错误、404 和校验响应携带同一 trace', async t => {
  const app = await buildApp({ databasePath: ':memory:', logger: silentLogger });
  t.after(() => app.close());
  const health = await app.inject('/health');
  assert.equal(health.statusCode, 200);
  assert.match(health.headers['x-trace-id'] as string, /^[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}$/);
  assert.equal(health.json().traceId, health.headers['x-trace-id']);
  for (const [url, statusCode, code] of [
    ['/demo/error', 500, 'INTERNAL_ERROR'], ['/missing', 404, 'NOT_FOUND'],
    ['/users/no-number', 400, 'VALIDATION_ERROR'], ['/users/42', 404, 'USER_NOT_FOUND'],
  ] as const) {
    const response = await app.inject({ url, headers: { 'x-trace-id': traceId } });
    assert.equal(response.statusCode, statusCode);
    assert.equal(response.json().code, code);
    assert.equal(response.json().traceId, traceId);
    assert.equal(response.headers['x-trace-id'], traceId);
    assert.ok(!response.body.includes('示例内部异常'));
    assert.ok(!response.body.includes('stack'));
  }
  const invalid = await app.inject({ method: 'POST', url: '/users', payload: { name: ' ', email: 'invalid' } });
  assert.equal(invalid.statusCode, 400);
});

test('并发请求的 Promise、定时器和 Worker 保持各自 trace', async t => {
  const app = await buildApp({ databasePath: ':memory:', logger: silentLogger });
  t.after(() => app.close());
  const traces = Array.from({ length: 8 }, () => randomUUID().replaceAll('-', ''));
  await Promise.all(traces.map(async id => {
    const response = await app.inject({ url: '/demo/async', headers: { 'x-trace-id': id } });
    assert.equal(response.statusCode, 200, response.body);
    const body = response.json();
    assert.equal(body.traceId, id);
    assert.equal(body.worker.traceId, id);
    assert.equal(body.worker.sum, 5_000_050_000);
    for (const task of body.tasks) assert.equal(task.traceId, id);
    assert.equal(response.headers['x-trace-id'], id);
  }));
});

test('真实 HTTP 两个服务之间传播两个 trace header，并保留采样标志', async t => {
  const upstream = await buildApp({ databasePath: ':memory:', logger: silentLogger });
  const seen: { x?: string | string[]; parent?: string | string[] } = {};
  upstream.addHook('onRequest', async request => {
    seen.x = request.headers['x-trace-id'];
    seen.parent = request.headers.traceparent;
  });
  await upstream.listen({ host: '127.0.0.1', port: 0 });
  t.after(() => upstream.close());
  const app = await buildApp({ databasePath: ':memory:', logger: silentLogger, externalBaseUrl: upstream.listeningOrigin });
  t.after(() => app.close());
  await app.listen({ host: '127.0.0.1', port: 0 });
  const response = await fetch(`${app.listeningOrigin}/demo/external`, {
    headers: { traceparent: `00-${traceId}-${parentSpan}-00`, 'x-trace-id': 'b'.repeat(32) },
  });
  assert.equal(response.status, 200);
  const body = await response.json() as { traceId: string; upstream: { traceId: string } };
  assert.equal(body.traceId, traceId);
  assert.equal(body.upstream.traceId, traceId);
  assert.equal(seen.x, traceId);
  assert.match(seen.parent as string, new RegExp(`^00-${traceId}-[0-9a-f]{16}-00$`));
  assert.notEqual((seen.parent as string).split('-')[2], parentSpan);
});

test('外部接口失败转换为统一的 502 错误', async t => {
  // 用 onRequest 模拟网关失败。
  const failing = await buildApp({ databasePath: ':memory:', logger: silentLogger });
  failing.addHook('onRequest', async (_request, reply) => { await reply.code(503).send({ message: 'unavailable' }); });
  await failing.listen({ host: '127.0.0.1', port: 0 });
  t.after(() => failing.close());
  const app = await buildApp({ databasePath: ':memory:', logger: silentLogger, externalBaseUrl: failing.listeningOrigin });
  t.after(() => app.close());
  const response = await app.inject({ url: '/demo/external', headers: { 'x-trace-id': traceId } });
  assert.equal(response.statusCode, 502);
  assert.equal(response.json().code, 'UPSTREAM_ERROR');
  assert.equal(response.json().traceId, traceId);
});

test('HTTP 返回后的后台任务保留 trace，并捕获失败；关闭服务等待任务完成', async () => {
  const lines: string[] = [];
  const stream = new Writable({ write(chunk, _encoding, callback) { lines.push(String(chunk)); callback(); } });
  const logger = createLogger('info', stream);
  const app = await buildApp({ databasePath: ':memory:', logger });
  try {
    const response = await app.inject({
      method: 'POST', url: '/demo/background', headers: { 'x-trace-id': traceId }, payload: { fail: true },
    });
    assert.equal(response.statusCode, 202);
    assert.equal(response.json().traceId, traceId);
  } finally { await app.close(); }
  const logs = lines.flatMap(line => line.trim().split('\n').map(value => JSON.parse(value)));
  const failure = logs.find(log => log.msg === '后台任务失败');
  assert.ok(failure);
  assert.equal(failure.traceId, traceId);
  assert.ok(failure.jobId);
});

test('Drizzle CRUD、唯一约束以及失败事务后的数据库可用性', async t => {
  const app = await buildApp({ databasePath: ':memory:', logger: silentLogger });
  t.after(() => app.close());
  const payload = { name: '张三', email: 'zhangsan@example.com' };
  const created = await app.inject({ method: 'POST', url: '/users', payload });
  assert.equal(created.statusCode, 201, created.body);
  const user = created.json().data;
  const duplicate = await app.inject({ method: 'POST', url: '/users', payload });
  assert.equal(duplicate.statusCode, 409, duplicate.body);
  assert.equal(duplicate.json().code, 'EMAIL_EXISTS');
  const list = await app.inject('/users');
  assert.equal(list.json().data.length, 1);
  const read = await app.inject(`/users/${user.id}`);
  assert.equal(read.json().data.email, payload.email);
  const updated = await app.inject({ method: 'PATCH', url: `/users/${user.id}`, payload: { name: '李四' } });
  assert.equal(updated.json().data.name, '李四');
  const deleted = await app.inject({ method: 'DELETE', url: `/users/${user.id}` });
  assert.equal(deleted.statusCode, 204);
  assert.equal((await app.inject(`/users/${user.id}`)).statusCode, 404);
});

test('Pino 动态绑定：业务日志、数据库日志与请求日志使用一致 trace', async t => {
  const lines: string[] = [];
  const stream = new Writable({ write(chunk, _encoding, callback) { lines.push(String(chunk)); callback(); } });
  const logger = createLogger('debug', stream);
  const app = await buildApp({ databasePath: ':memory:', logger });
  t.after(() => app.close());
  lines.length = 0;
  await app.inject({ method: 'POST', url: '/users', headers: { 'x-trace-id': traceId }, payload: { name: '日志测试', email: 'log@example.com' } });
  const logs = lines.flatMap(line => line.trim().split('\n').map(value => JSON.parse(value)));
  for (const message of ['收到请求', '执行数据库查询', '创建用户成功', '请求完成']) {
    const matched = logs.filter(log => log.msg === message);
    assert.ok(matched.length > 0, `缺少日志: ${message}`);
    for (const log of matched) assert.equal(log.traceId, traceId);
  }
  assert.equal(traceStorage.getStore(), undefined);
});
