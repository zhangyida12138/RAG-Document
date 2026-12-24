/**
 * docs/auth-design.md §8 的 11 条用例（第 11 条见 security.test.ts）。
 * 全部走真实 HTTP + 内存存储。
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CSRF_HEADER_NAME } from '@ragdoc/contracts';
import type { ApiErrorBody, AuthResponse } from '@ragdoc/contracts';
import { digestSessionToken } from '../src/security/session-token.ts';
import { TEST_ALLOWED_ORIGIN, TEST_PASSWORD, createTestConfig, createTestServer } from './helpers.ts';
import type { TestServer } from './helpers.ts';

async function register(
  server: TestServer,
  payload: Record<string, unknown> = {
    email: 'alice@example.com',
    password: TEST_PASSWORD,
    displayName: 'Alice',
  },
): Promise<Response> {
  const csrfToken = await server.ensureCsrf();
  return server.request('/api/auth/register', {
    method: 'POST',
    body: { displayName: 'Alice', ...payload },
    headers: { [CSRF_HEADER_NAME]: csrfToken },
  });
}

async function login(server: TestServer, email: string, password: string): Promise<Response> {
  const csrfToken = await server.ensureCsrf();
  return server.request('/api/auth/login', {
    method: 'POST',
    body: { email, password },
    headers: { [CSRF_HEADER_NAME]: csrfToken },
  });
}

describe('POST /api/auth/register', () => {
  it('注册成功：201、下发 rag_sid，库中只存摘要且与 Cookie 值不同', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    const response = await register(server);
    assert.equal(response.status, 201);
    const body = (await response.json()) as AuthResponse;
    assert.equal(body.user.email, 'alice@example.com');
    assert.equal(body.user.displayName, 'Alice');
    assert.deepEqual(Object.keys(body.user).sort(), ['createdAt', 'displayName', 'email', 'id']);

    const sessionCookie = response.headers.getSetCookie().find((item) => item.startsWith('rag_sid='));
    assert.ok(sessionCookie !== undefined, '注册成功应下发 rag_sid');
    assert.match(sessionCookie, /HttpOnly/);
    assert.match(sessionCookie, /SameSite=Lax/);
    assert.match(sessionCookie, /Path=\//);
    assert.match(sessionCookie, /Max-Age=604800/);
    assert.doesNotMatch(sessionCookie, /Secure/);

    const token = server.jar.get('rag_sid');
    assert.ok(token !== undefined);
    const digest = digestSessionToken(token, server.config.sessionSecret);
    const session = await server.stores.sessions.findByTokenDigest(digest);
    assert.ok(session !== undefined, '应按摘要查到会话');
    assert.equal(session.tokenDigest, digest);
    assert.notEqual(session.tokenDigest, token, '库里不能存原始令牌');
    assert.equal(await server.stores.sessions.findByTokenDigest(token), undefined, '原始令牌不得入库');

    const user = await server.stores.users.findByEmail('alice@example.com');
    assert.ok(user !== undefined);
    assert.match(user.passwordHash, /^scrypt\$ln=15,r=8,p=1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/);
  });

  it('重复邮箱（大小写变体）→ 409 EMAIL_TAKEN', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    assert.equal((await register(server)).status, 201);
    const duplicate = await register(server, { email: '  Alice@Example.COM ', password: TEST_PASSWORD });

    assert.equal(duplicate.status, 409);
    const body = (await duplicate.json()) as ApiErrorBody;
    assert.equal(body.error.code, 'EMAIL_TAKEN');
  });

  it('注册按 IP 限流 → 429，且阈值可通过 config 注入（不写死）', async (t) => {
    const base = createTestConfig();
    const server = await createTestServer({
      config: { rateLimit: { ...base.rateLimit, registerIp: { limit: 2, windowMs: 3_600_000 } } },
    });
    t.after(() => server.close());

    assert.equal((await register(server, { email: 'one@example.com', password: TEST_PASSWORD })).status, 201);
    assert.equal((await register(server, { email: 'two@example.com', password: TEST_PASSWORD })).status, 201);

    const limited = await register(server, { email: 'three@example.com', password: TEST_PASSWORD });
    assert.equal(limited.status, 429);
    assert.equal(((await limited.json()) as ApiErrorBody).error.code, 'RATE_LIMITED');
    assert.ok(Number.parseInt(limited.headers.get('retry-after') ?? '0', 10) > 0);
  });

  it('弱密码 / 非法邮箱 → 400 VALIDATION_ERROR 且 details 指向字段', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    const weak = await register(server, { email: 'bob@example.com', password: 'short' });
    assert.equal(weak.status, 400);
    const weakBody = (await weak.json()) as ApiErrorBody;
    assert.equal(weakBody.error.code, 'VALIDATION_ERROR');
    assert.deepEqual(
      weakBody.error.details?.map((item) => item.field),
      ['password'],
    );

    const badEmail = await register(server, { email: 'not-an-email', password: TEST_PASSWORD });
    assert.equal(badEmail.status, 400);
    const badEmailBody = (await badEmail.json()) as ApiErrorBody;
    assert.equal(badEmailBody.error.code, 'VALIDATION_ERROR');
    assert.deepEqual(
      badEmailBody.error.details?.map((item) => item.field),
      ['email'],
    );
  });
});

describe('POST /api/auth/login', () => {
  it('密码错误与邮箱不存在都返回同样的 401 INVALID_CREDENTIALS', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    assert.equal((await register(server)).status, 201);

    const wrongPassword = await login(server, 'alice@example.com', 'wrong-password-123');
    assert.equal(wrongPassword.status, 401);
    const wrongPasswordText = await wrongPassword.text();

    const unknownEmail = await login(server, 'nobody@example.com', TEST_PASSWORD);
    assert.equal(unknownEmail.status, 401);
    const unknownEmailText = await unknownEmail.text();

    assert.equal(wrongPasswordText, unknownEmailText, '两种失败必须不可区分');
    assert.equal((JSON.parse(wrongPasswordText) as ApiErrorBody).error.code, 'INVALID_CREDENTIALS');
  });

  it('停用账号 → 403 ACCOUNT_DISABLED，既有会话同时失效（401）', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    assert.equal((await register(server)).status, 201);
    const user = await server.stores.users.findByEmail('alice@example.com');
    assert.ok(user !== undefined);
    await server.stores.users.updateStatus(user.id, 'disabled', new Date());

    const sessionAfterDisable = await server.request('/api/auth/session');
    assert.equal(sessionAfterDisable.status, 401);
    assert.equal(((await sessionAfterDisable.json()) as ApiErrorBody).error.code, 'UNAUTHENTICATED');

    const disabledLogin = await login(server, 'alice@example.com', TEST_PASSWORD);
    assert.equal(disabledLogin.status, 403);
    assert.equal(((await disabledLogin.json()) as ApiErrorBody).error.code, 'ACCOUNT_DISABLED');
  });

  it('连续失败超过阈值 → 429 RATE_LIMITED 且带 Retry-After', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    assert.equal((await register(server)).status, 201);
    const limit = server.config.rateLimit.loginIp.limit;

    for (let attempt = 0; attempt < limit; attempt += 1) {
      const response = await login(server, 'alice@example.com', 'wrong-password-123');
      assert.equal(response.status, 401, `第 ${attempt + 1} 次应仍是 401`);
    }

    const limited = await login(server, 'alice@example.com', TEST_PASSWORD);
    assert.equal(limited.status, 429);
    assert.equal(((await limited.json()) as ApiErrorBody).error.code, 'RATE_LIMITED');
    const retryAfter = limited.headers.get('retry-after');
    assert.ok(retryAfter !== null, '429 必须带 Retry-After');
    assert.ok(Number.parseInt(retryAfter, 10) > 0);
  });
});

describe('会话与 CSRF', () => {
  it('受保护接口：无 Cookie → 401，带会话 → 200', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    const anonymous = await server.request('/api/notes');
    assert.equal(anonymous.status, 401);
    assert.equal(((await anonymous.json()) as ApiErrorBody).error.code, 'UNAUTHENTICATED');

    assert.equal((await register(server)).status, 201);

    const authorized = await server.request('/api/notes');
    assert.equal(authorized.status, 200);
    assert.deepEqual(await authorized.json(), { notes: [] });

    const session = await server.request('/api/auth/session');
    assert.equal(session.status, 200);
    const sessionBody = (await session.json()) as {
      user: { email: string };
      session: { id: string; createdAt: string; lastUsedAt: string; expiresAt: string };
    };
    assert.equal(sessionBody.user.email, 'alice@example.com');
    assert.ok(sessionBody.session.id.length > 0);
    const ttlMs = new Date(sessionBody.session.expiresAt).getTime() - new Date(sessionBody.session.createdAt).getTime();
    assert.equal(ttlMs, server.config.sessionTtlMs);
  });

  it('缺少或伪造 X-CSRF-Token → 403 CSRF_INVALID', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    const csrfToken = await server.ensureCsrf();
    const missingHeader = await server.request('/api/auth/register', {
      method: 'POST',
      body: { email: 'alice@example.com', password: TEST_PASSWORD, displayName: 'Alice' },
    });
    assert.equal(missingHeader.status, 403);
    assert.equal(((await missingHeader.json()) as ApiErrorBody).error.code, 'CSRF_INVALID');

    const tampered = `${csrfToken.slice(0, -3)}aaa`;
    const forged = await server.request('/api/auth/register', {
      method: 'POST',
      body: { email: 'alice@example.com', password: TEST_PASSWORD, displayName: 'Alice' },
      headers: { [CSRF_HEADER_NAME]: tampered, cookie: `rag_csrf=${tampered}` },
    });
    assert.equal(forged.status, 403);
    assert.equal(((await forged.json()) as ApiErrorBody).error.code, 'CSRF_INVALID');

    const mismatched = await server.request('/api/auth/register', {
      method: 'POST',
      body: { email: 'alice@example.com', password: TEST_PASSWORD, displayName: 'Alice' },
      headers: { [CSRF_HEADER_NAME]: `${csrfToken}x` },
    });
    assert.equal(mismatched.status, 403);
    assert.equal(((await mismatched.json()) as ApiErrorBody).error.code, 'CSRF_INVALID');
  });

  it('Origin 不在允许列表 → 403 ORIGIN_NOT_ALLOWED；允许的 Origin 正常放行', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    const csrfToken = await server.ensureCsrf();
    const blocked = await server.request('/api/auth/register', {
      method: 'POST',
      body: { email: 'alice@example.com', password: TEST_PASSWORD, displayName: 'Alice' },
      headers: { [CSRF_HEADER_NAME]: csrfToken },
      origin: 'http://evil.example.com',
    });
    assert.equal(blocked.status, 403);
    assert.equal(((await blocked.json()) as ApiErrorBody).error.code, 'ORIGIN_NOT_ALLOWED');

    const allowed = await server.request('/api/auth/register', {
      method: 'POST',
      body: { email: 'alice@example.com', password: TEST_PASSWORD, displayName: 'Alice' },
      headers: { [CSRF_HEADER_NAME]: csrfToken },
      origin: TEST_ALLOWED_ORIGIN,
    });
    assert.equal(allowed.status, 201);
  });

  it('登出后旧 Cookie 失效（401）且 Cookie 被清除', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    assert.equal((await register(server)).status, 201);
    const token = server.jar.get('rag_sid');
    assert.ok(token !== undefined);

    const csrfToken = await server.ensureCsrf();
    const logout = await server.request('/api/auth/logout', {
      method: 'POST',
      headers: { [CSRF_HEADER_NAME]: csrfToken },
    });
    assert.equal(logout.status, 200);
    assert.deepEqual(await logout.json(), { ok: true });

    const cleared = logout.headers.getSetCookie().find((item) => item.startsWith('rag_sid='));
    assert.ok(cleared !== undefined);
    assert.match(cleared, /Max-Age=0/);
    assert.equal(server.jar.get('rag_sid'), undefined, 'Cookie 罐应已删除 rag_sid');

    const reused = await server.request('/api/auth/session', {
      headers: { cookie: `rag_sid=${token}` },
    });
    assert.equal(reused.status, 401);
    assert.equal(((await reused.json()) as ApiErrorBody).error.code, 'UNAUTHENTICATED');
  });
});
