import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CSRF_HEADER_NAME } from '@ragdoc/contracts';
import { issueShareToken, SHARE_LINK_TTL_MS, verifyShareToken } from '../src/security/share-link.ts';
import { TEST_PASSWORD, createTestServer } from './helpers.ts';
import type { TestServer } from './helpers.ts';

const SECRET = 'test-session-secret-0123456789';

describe('临时分享链接凭据', () => {
  it('有效期内可校验，过期后失效', () => {
    const now = 1_700_000_000_000;
    const issued = issueShareToken('note-1', SECRET, now);
    assert.equal(issued.expiresAt, now + SHARE_LINK_TTL_MS);
    assert.equal(SHARE_LINK_TTL_MS, 10 * 60 * 1000);

    const ok = verifyShareToken(issued.token, SECRET, now + SHARE_LINK_TTL_MS - 1);
    assert.deepEqual(ok, { valid: true, noteId: 'note-1', expiresAt: issued.expiresAt });

    assert.equal(verifyShareToken(issued.token, SECRET, now + SHARE_LINK_TTL_MS).valid, false);
    assert.equal(verifyShareToken(issued.token, SECRET, now + SHARE_LINK_TTL_MS + 1).valid, false);
  });

  it('篡改/伪造/空令牌一律失效', () => {
    const now = 1_700_000_000_000;
    const { token } = issueShareToken('note-1', SECRET, now);
    assert.equal(verifyShareToken('', SECRET, now).valid, false);
    assert.equal(verifyShareToken('not-a-token', SECRET, now).valid, false);
    assert.equal(verifyShareToken(`${token}x`, SECRET, now).valid, false);
    assert.equal(verifyShareToken(token, 'other-secret', now).valid, false);
    const [data] = token.split('.');
    assert.equal(verifyShareToken(`${data}.forged`, SECRET, now).valid, false);
  });

  it('同一笔记多次签发产生不同凭据', () => {
    const now = 1_700_000_000_000;
    const first = issueShareToken('note-1', SECRET, now);
    const second = issueShareToken('note-1', SECRET, now);
    assert.notEqual(first.token, second.token);
    assert.equal(verifyShareToken(first.token, SECRET, now).valid, true);
    assert.equal(verifyShareToken(second.token, SECRET, now).valid, true);
  });
});

async function send(
  server: TestServer,
  method: string,
  path: string,
  body?: unknown,
): Promise<Response> {
  const csrfToken = await server.ensureCsrf();
  return server.request(path, { method, body, headers: { [CSRF_HEADER_NAME]: csrfToken } });
}

describe('临时分享链接 HTTP', () => {
  it('匿名不能签发、领取或通过旧接口直接读取正文', async () => {
    const server = await createTestServer();
    try {
      const noteId = crypto.randomUUID();
      const { token } = issueShareToken(noteId, SECRET, Date.now());
      assert.equal((await send(server, 'POST', '/api/share', { noteId })).status, 401);
      assert.equal((await send(server, 'POST', '/api/share/' + token, {})).status, 401);
      assert.equal((await server.request('/api/share/' + token)).status, 405);
    } finally { await server.close(); }
  });

  it('拒绝领取过期、伪造或篡改的授权链接', async () => {
    const now = Date.now();
    const server = await createTestServer({config: {now: () => now, sessionSecret: SECRET}});
    try {
      assert.equal((await send(server, 'POST', '/api/auth/register',
        { email: 'share@example.test', password: TEST_PASSWORD, displayName: '测试用户' })).status, 201);
      const noteId = crypto.randomUUID();
      const expired = issueShareToken(noteId, SECRET, now - SHARE_LINK_TTL_MS);
      const issued = issueShareToken(noteId, SECRET, now);
      for (const token of [expired.token, issued.token + 'x', 'forged']) {
        const res = await send(server, 'POST', '/api/share/' + token, {});
        assert.equal(res.status, 404);
      }
      assert.equal((await send(server, 'POST', '/api/share', {noteId})).status, 404);
    } finally { await server.close(); }
  });
});
