import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { type TestContext } from 'node:test';

async function startServer(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'fastify-trace-'));
  const preload = `process.on('message', message => {
    if (message === 'exception') setImmediate(() => { throw new Error('test fatal exception'); });
    if (message === 'rejection') void Promise.reject(new Error('test fatal rejection'));
  }); process.channel?.unref();`;
  const child = spawn(process.execPath, [
    '--import', `data:text/javascript,${encodeURIComponent(preload)}`,
    fileURLToPath(new URL('../src/server.js', import.meta.url)),
  ], {
    env: { ...process.env, PORT: '0', HOST: '127.0.0.1', DATABASE_PATH: join(directory, 'test.sqlite'), LOG_LEVEL: 'info', EXTERNAL_BASE_URL: '' },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let output = '';
  const { stdout, stderr } = child;
  assert.ok(stdout);
  assert.ok(stderr);
  stdout.setEncoding('utf8');
  stderr.setEncoding('utf8');
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(resolve => {
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await exited;
    await rm(directory, { recursive: true, force: true });
  });
  const origin = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`启动超时: ${output}`)), 5000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', () => { clearTimeout(timer); reject(new Error(`服务提前退出: ${output}`)); });
    stdout.on('data', (chunk: string) => {
      output += chunk;
      const match = /Server listening at (http:\/\/[0-9.:]+)/.exec(output);
      if (match) { clearTimeout(timer); resolve(match[1]!); }
    });
    stderr.on('data', (chunk: string) => { output += chunk; });
  });
  return { child, origin, exited, logs: () => output };
}

test('实际服务启动、自调用 HTTP 链路和 SIGTERM 正常关闭', { timeout: 10_000 }, async t => {
  const server = await startServer(t);
  const traceId = '0123456789abcdef0123456789abcdef';
  const response = await fetch(`${server.origin}/demo/external`, { headers: { 'x-trace-id': traceId } });
  assert.equal(response.status, 200);
  const body = await response.json() as { traceId: string; upstream: { traceId: string } };
  assert.equal(body.traceId, traceId);
  assert.equal(body.upstream.traceId, traceId);
  server.child.kill('SIGTERM');
  const exit = await server.exited;
  assert.equal(exit.code, 0);
  assert.equal(exit.signal, null);
  assert.match(server.logs(), /开始关闭服务/);
});

for (const [event, reason] of [['exception', 'uncaughtException'], ['rejection', 'unhandledRejection']] as const) {
  test(`进程级 ${reason} 记录 fatal 日志并以非零状态退出`, { timeout: 10_000 }, async t => {
    const server = await startServer(t);
    server.child.send(event);
    const exit = await server.exited;
    assert.equal(exit.code, 1);
    assert.equal(exit.signal, null);
    assert.match(server.logs(), new RegExp(reason));
    assert.match(server.logs(), /"level":60/);
  });
}
