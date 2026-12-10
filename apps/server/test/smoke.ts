/**
 * 冒烟脚本（npm run smoke）：内存存储 + 真实 HTTP，跑一遍主要链路并逐行打印结果。
 * 任一环节不符合预期即 process.exitCode = 1。
 *
 * 健康检查 → 取 CSRF → 注册 → 登录 → 访问 /api/notes → 登出
 */

import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { createMemoryStores } from '../src/store/memory.ts';
import { createCookieJar } from './helpers.ts';

const CSRF_HEADER = 'x-csrf-token';

function fail(message: string): never {
  throw new Error(message);
}

async function main(): Promise<void> {
  const config = loadConfig({
    NODE_ENV: 'test',
    SESSION_SECRET: 'smoke-session-secret',
    PORT: '0',
    ALLOWED_ORIGINS: 'http://localhost:5173',
  });
  const stores = createMemoryStores();
  const app = createApp({ config, stores });

  await new Promise<void>((resolve, reject) => {
    app.server.once('error', reject);
    app.server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = app.server.address();
  if (address === null || typeof address === 'string') fail('无法获取监听地址');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const jar = createCookieJar();

  async function call(
    path: string,
    init: { method?: string; body?: unknown; csrfToken?: string } = {},
  ): Promise<{ status: number; body: unknown; response: Response }> {
    const headers: Record<string, string> = {};
    const cookie = jar.header();
    if (cookie !== undefined) headers['cookie'] = cookie;
    if (init.csrfToken !== undefined) headers[CSRF_HEADER] = init.csrfToken;
    let body: string | undefined;
    if (init.body !== undefined) {
      body = JSON.stringify(init.body);
      headers['content-type'] = 'application/json';
    }
    const response = await fetch(`${baseUrl}${path}`, { method: init.method ?? 'GET', headers, body });
    jar.absorb(response);
    const text = await response.text();
    const parsed: unknown = text.length === 0 ? null : (JSON.parse(text) as unknown);
    return { status: response.status, body: parsed, response };
  }

  function expect(step: string, actual: number, expected: number, detail?: unknown): void {
    if (actual !== expected) {
      console.error(`✗ ${step}：期望 ${expected}，实际 ${actual}`, detail ?? '');
      fail(`${step} 失败`);
    }
    console.log(`✓ ${step} → ${actual}`);
  }

  try {
    console.log(`[smoke] 目标 ${baseUrl}`);

    const health = await call('/api/health');
    expect('健康检查 GET /api/health', health.status, 200, health.body);

    const csrf = await call('/api/auth/csrf');
    expect('取 CSRF GET /api/auth/csrf', csrf.status, 200, csrf.body);
    const csrfToken = jar.get('rag_csrf') ?? fail('未拿到 rag_csrf Cookie');

    const email = `smoke-${Date.now()}@example.com`;
    const registered = await call('/api/auth/register', {
      method: 'POST',
      body: { email, password: 'correct-horse-battery', displayName: '冒烟用户' },
      csrfToken,
    });
    expect('注册 POST /api/auth/register', registered.status, 201, registered.body);
    console.log(`  注册邮箱：${email}`);

    const loggedIn = await call('/api/auth/login', {
      method: 'POST',
      body: { email, password: 'correct-horse-battery' },
      csrfToken,
    });
    expect('登录 POST /api/auth/login', loggedIn.status, 200, loggedIn.body);

    const notes = await call('/api/notes');
    expect('受保护接口 GET /api/notes', notes.status, 200, notes.body);

    const session = await call('/api/auth/session');
    expect('当前会话 GET /api/auth/session', session.status, 200, session.body);

    const loggedOut = await call('/api/auth/logout', { method: 'POST', csrfToken });
    expect('登出 POST /api/auth/logout', loggedOut.status, 200, loggedOut.body);

    const afterLogout = await call('/api/auth/session');
    expect('登出后会话失效 GET /api/auth/session', afterLogout.status, 401, afterLogout.body);

    console.log('[smoke] 全部通过');
  } finally {
    await app.close();
  }
}

// 被 node --test 当作测试文件加载时不执行（由 package.json 的 smoke 脚本负责运行）。
if (process.env['NODE_TEST_CONTEXT'] === undefined) {
  try {
    await main();
  } catch (error) {
    console.error('[smoke] 失败：', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
