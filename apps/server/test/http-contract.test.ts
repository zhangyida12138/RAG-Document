/** HTTP 契约边界：健康检查、404、405、413、非法 JSON、CSRF Cookie 属性。 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CSRF_HEADER_NAME, CSRF_COOKIE_NAME } from '@ragdoc/contracts';
import type { ApiErrorBody, CsrfResponse } from '@ragdoc/contracts';
import { TEST_PASSWORD, createTestServer } from './helpers.ts';

describe('HTTP 契约', () => {
  it('GET /api/health → 200 { status: "ok" }', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    const response = await server.request('/api/health');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok' });
  });

  it('未知路径 → 404 NOT_FOUND', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    const response = await server.request('/api/does-not-exist');
    assert.equal(response.status, 404);
    assert.equal(((await response.json()) as ApiErrorBody).error.code, 'NOT_FOUND');
  });

  it('方法不符 → 405 METHOD_NOT_ALLOWED 并给出 Allow', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    const response = await server.request('/api/auth/login');
    assert.equal(response.status, 405);
    assert.equal(((await response.json()) as ApiErrorBody).error.code, 'METHOD_NOT_ALLOWED');
    assert.match(response.headers.get('allow') ?? '', /POST/);
  });

  it('请求体超过 32 KiB → 413 PAYLOAD_TOO_LARGE', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    const csrfToken = await server.ensureCsrf();
    const response = await server.request('/api/auth/register', {
      method: 'POST',
      body: { email: 'big@example.com', password: TEST_PASSWORD, displayName: 'x'.repeat(40 * 1024) },
      headers: { [CSRF_HEADER_NAME]: csrfToken },
    });
    assert.equal(response.status, 413);
    assert.equal(((await response.json()) as ApiErrorBody).error.code, 'PAYLOAD_TOO_LARGE');
  });

  it('非法 JSON → 400 VALIDATION_ERROR，details 指向 body', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    const csrfToken = await server.ensureCsrf();
    const response = await server.request('/api/auth/register', {
      method: 'POST',
      body: '{not-json',
      headers: { [CSRF_HEADER_NAME]: csrfToken, 'content-type': 'application/json' },
    });
    assert.equal(response.status, 400);
    const body = (await response.json()) as ApiErrorBody;
    assert.equal(body.error.code, 'VALIDATION_ERROR');
    assert.deepEqual(
      body.error.details?.map((item) => item.field),
      ['body'],
    );
  });

  it('GET /api/auth/csrf 下发非 HttpOnly 的 rag_csrf Cookie', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    const response = await server.request('/api/auth/csrf');
    assert.equal(response.status, 200);
    const body = (await response.json()) as CsrfResponse;
    assert.equal(body.csrfToken.split('.').length, 2);

    const cookie = response.headers.getSetCookie().find((item) => item.startsWith(`${CSRF_COOKIE_NAME}=`));
    assert.ok(cookie !== undefined);
    assert.doesNotMatch(cookie, /HttpOnly/, '前端需要读取 rag_csrf，不能是 HttpOnly');
    assert.match(cookie, /SameSite=Lax/);
    assert.equal(server.jar.get(CSRF_COOKIE_NAME), body.csrfToken);
  });

  it('生产配置下 Cookie 带 Secure', async (t) => {
    const server = await createTestServer({ config: { cookieSecure: true } });
    t.after(() => server.close());

    const csrfToken = await server.ensureCsrf();
    const response = await server.request('/api/auth/register', {
      method: 'POST',
      body: { email: 'alice@example.com', password: TEST_PASSWORD, displayName: '测试用户' },
      headers: { [CSRF_HEADER_NAME]: csrfToken },
    });
    assert.equal(response.status, 201);
    const cookie = response.headers.getSetCookie().find((item) => item.startsWith('rag_sid='));
    assert.ok(cookie !== undefined);
    assert.match(cookie, /Secure/);
    assert.match(cookie, /HttpOnly/);
  });
});

it('内部异常隐藏敏感信息并返回可定位的请求编号', async (t) => {
  const server = await createTestServer();
  t.after(() => server.close());
  const token = await server.ensureCsrf();
  server.stores.users.findByEmail = async () => {
    throw new Error('secret_database_driver_detail');
  };
  const response = await server.request('/api/auth/login', {
    method: 'POST',
    headers: { [CSRF_HEADER_NAME]: token },
    body: { email: 'test@example.com', password: TEST_PASSWORD },
  });
  assert.equal(response.status, 500);
  const body = (await response.json()) as ApiErrorBody;
  assert.equal(body.error.code, 'INTERNAL_ERROR');
  assert(body.error.requestId);
  assert.equal(body.error.requestId, response.headers.get('x-request-id'));
  assert.doesNotMatch(JSON.stringify(body), /secret_database_driver_detail|stack|SELECT/);
});
