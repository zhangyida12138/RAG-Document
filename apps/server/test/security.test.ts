/** 安全原语单元测试（docs/auth-design.md §8 第 11 条）。 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { issueCsrfToken, safeEqual, verifyCsrfToken } from '../src/security/csrf.ts';
import { hashPassword, parsePasswordHash, verifyPassword } from '../src/security/password.ts';
import { FixedWindowRateLimiter } from '../src/security/rate-limit.ts';
import { digestSessionToken, generateSessionToken } from '../src/security/session-token.ts';

const PASSWORD = 'correct-horse-battery';

describe('password', () => {
  it('同一密码两次哈希不同，但都能校验通过', async () => {
    const first = await hashPassword(PASSWORD);
    const second = await hashPassword(PASSWORD);
    assert.notEqual(first, second, 'salt 必须随机');
    assert.match(first, /^scrypt\$ln=15,r=8,p=1\$/);
    assert.equal(await verifyPassword(PASSWORD, first), true);
    assert.equal(await verifyPassword(PASSWORD, second), true);
    assert.equal(await verifyPassword(`${PASSWORD}x`, first), false);
  });

  it('哈希串结构可解析，salt 16 字节 / 摘要 32 字节', async () => {
    const parsed = parsePasswordHash(await hashPassword(PASSWORD));
    assert.ok(parsed !== undefined);
    assert.equal(parsed.logN, 15);
    assert.equal(parsed.r, 8);
    assert.equal(parsed.p, 1);
    assert.equal(parsed.salt.byteLength, 16);
    assert.equal(parsed.key.byteLength, 32);
  });

  it('非法哈希串不会抛错，只返回不匹配', async () => {
    for (const stored of ['plain-text', 'scrypt$ln=15,r=8,p=1$short$short', 'bcrypt$x$y$z']) {
      assert.equal(await verifyPassword(PASSWORD, stored), false);
    }
  });
});

describe('session token', () => {
  it('令牌随机且为 43 字符 base64url', () => {
    const first = generateSessionToken();
    const second = generateSessionToken();
    assert.notEqual(first, second);
    assert.match(first, /^[A-Za-z0-9_-]{43}$/);
  });

  it('摘要稳定、不可逆、换密钥即不同', () => {
    const token = generateSessionToken();
    const digest = digestSessionToken(token, 'secret-a');
    assert.match(digest, /^[0-9a-f]{64}$/);
    assert.notEqual(digest, token);
    assert.equal(digestSessionToken(token, 'secret-a'), digest, '同密钥同令牌必须稳定');
    assert.notEqual(digestSessionToken(token, 'secret-b'), digest, '换密钥摘要必须不同');
    assert.notEqual(digestSessionToken(generateSessionToken(), 'secret-a'), digest);
  });
});

describe('csrf', () => {
  it('签发的 token 可校验，结构为 nonce.sig', () => {
    const token = issueCsrfToken('csrf-secret');
    const segments = token.split('.');
    assert.equal(segments.length, 2);
    assert.match(segments[0] ?? '', /^[A-Za-z0-9_-]{22}$/);
    assert.match(segments[1] ?? '', /^[A-Za-z0-9_-]{22}$/);
    assert.equal(verifyCsrfToken(token, 'csrf-secret'), true);
  });

  it('篡改 nonce / 签名或用错密钥都校验失败', () => {
    const token = issueCsrfToken('csrf-secret');
    const [nonce = '', signature = ''] = token.split('.');
    const otherNonce = issueCsrfToken('csrf-secret').split('.')[0] ?? '';
    assert.equal(verifyCsrfToken(`${otherNonce}.${signature}`, 'csrf-secret'), false, 'nonce 与签名必须配对');
    assert.equal(verifyCsrfToken(`${nonce}.${signature.slice(0, -2)}aa`, 'csrf-secret'), false);
    assert.equal(verifyCsrfToken(token, 'other-secret'), false);
    assert.equal(verifyCsrfToken('', 'csrf-secret'), false);
    assert.equal(verifyCsrfToken('nodot', 'csrf-secret'), false);
  });

  it('safeEqual 做常量时间比较且长度不同即否', () => {
    assert.equal(safeEqual('abc', 'abc'), true);
    assert.equal(safeEqual('abc', 'abd'), false);
    assert.equal(safeEqual('abc', 'abcd'), false);
  });
});

describe('rate limiter', () => {
  it('固定窗口内超限后拒绝，并给出 Retry-After 秒数', () => {
    const limiter = new FixedWindowRateLimiter();
    const rule = { limit: 3, windowMs: 60_000 };
    const start = 1_000_000;

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const result = limiter.consume('k', rule, start + attempt);
      assert.equal(result.allowed, true);
      assert.equal(result.remaining, 3 - attempt);
    }

    // 窗口在第一次 consume（start+1）时开启，resetAt = start+1+60000；此刻 start+4000 还剩 56001ms → 向上取整 57 秒。
    const blocked = limiter.consume('k', rule, start + 4_000);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.retryAfterSeconds, 57);

    const nextWindow = limiter.consume('k', rule, start + 60_001);
    assert.equal(nextWindow.allowed, true, '窗口过期后应重新计数');
  });

  it('不同 key 互不影响', () => {
    const limiter = new FixedWindowRateLimiter();
    const rule = { limit: 1, windowMs: 60_000 };
    assert.equal(limiter.consume('a', rule, 0).allowed, true);
    assert.equal(limiter.consume('a', rule, 1).allowed, false);
    assert.equal(limiter.consume('b', rule, 1).allowed, true);
  });
});
