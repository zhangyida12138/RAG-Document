/**
 * 账号缺省值与设备标签：
 * - 注册必须提供独立昵称
 * - 会话必须记录设备标签，供后续「会话列表 / 撤销指定设备」使用
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SESSION_COOKIE_NAME } from '@ragdoc/contracts';
import { digestSessionToken } from '../src/security/session-token.ts';
import { TEST_ALLOWED_ORIGIN, TEST_PASSWORD, createTestServer } from './helpers.ts';

function readCookie(header: string | undefined, name: string): string | undefined {
  if (header === undefined) return undefined;
  for (const part of header.split(';')) {
    const pair = part.trim();
    const separator = pair.indexOf('=');
    if (separator > 0 && pair.slice(0, separator) === name) {
      return pair.slice(separator + 1);
    }
  }
  return undefined;
}

test('注册昵称去除首尾空白，会话落设备标签且只存摘要', async () => {
  const server = await createTestServer();
  try {
    const csrf = await server.ensureCsrf();
    const response = await server.request('/api/auth/register', {
      method: 'POST',
      body: { email: '  Ada.Lovelace@Example.COM ', password: TEST_PASSWORD, displayName: '  艾达  ' },
      headers: {
        'x-csrf-token': csrf,
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36',
      },
      origin: TEST_ALLOWED_ORIGIN,
    });

    assert.equal(response.status, 201);
    const body = (await response.json()) as { user: { email: string; displayName: string } };
    assert.equal(body.user.email, 'ada.lovelace@example.com');
    assert.equal(body.user.displayName, '艾达');

    const token = readCookie(server.jar.header(), SESSION_COOKIE_NAME);
    assert.ok(token !== undefined && token.length > 0, '注册后应下发 rag_sid');

    const session = await server.stores.sessions.findByTokenDigest(
      digestSessionToken(token, server.config.sessionSecret),
    );
    assert.ok(session !== undefined, '会话应能按令牌摘要查到');
    assert.notEqual(session.tokenDigest, token, '库中只能是摘要，不能是原始令牌');
    assert.equal(session.deviceLabel, 'Chrome');
  } finally {
    await server.close();
  }
});

test('注册拒绝缺失、空白、超长和多行昵称', async t => {
  const server = await createTestServer();
  t.after(() => server.close());
  const csrf = await server.ensureCsrf();
  for (const displayName of [undefined, '   ', '名'.repeat(41), '名\n字']) {
    const response = await server.request('/api/auth/register', {
      method: 'POST', headers: { 'x-csrf-token': csrf },
      body: { email: 'new@example.com', password: TEST_PASSWORD, displayName },
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json() as { error: { details: [{ field: string }] } }).error.details[0].field, 'displayName');
  }
});
