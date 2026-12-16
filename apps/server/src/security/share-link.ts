/**
 * 临时分享链接凭据：无状态 HMAC 签名，10 分钟有效。
 *
 * - 载荷 `{ n: noteId, exp: epochMs, jti: 随机串 }`，同一笔记多次签发互不影响。
 * - 令牌 = base64url(JSON 载荷) + '.' + HMAC-SHA256(secret, 载荷片段)。
 * - 校验失败 / 过期 / 篡改一律返回 `{ valid: false }`，调用方统一按 404 处理，不泄露文档是否存在。
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const SHARE_LINK_TTL_MS = 10 * 60 * 1000;

type SharePayload = { n: string; exp: number; jti: string };

function sign(secret: string, data: string): string {
  return createHmac('sha256', secret).update(`share-grant:v1:${data}`).digest('base64url');
}

export function issueShareToken(
  noteId: string,
  secret: string,
  now: number,
): { token: string; expiresAt: number } {
  const expiresAt = now + SHARE_LINK_TTL_MS;
  const payload: SharePayload = { n: noteId, exp: expiresAt, jti: randomBytes(12).toString('base64url') };
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return { token: `${data}.${sign(secret, data)}`, expiresAt };
}

export type VerifyShareResult = { valid: true; noteId: string; expiresAt: number } | { valid: false };

export function verifyShareToken(token: string, secret: string, now: number): VerifyShareResult {
  if (typeof token !== 'string' || token.length === 0 || token.length > 2048) return { valid: false };
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return { valid: false };
  const data = token.slice(0, dot);
  const mac = token.slice(dot + 1);
  const expected = sign(secret, data);
  const actualBuffer = Buffer.from(mac, 'utf8');
  const expectedBuffer = Buffer.from(expected, 'utf8');
  if (actualBuffer.length !== expectedBuffer.length || !timingSafeEqual(actualBuffer, expectedBuffer)) {
    return { valid: false };
  }
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as Partial<SharePayload>;
    if (typeof parsed.n !== 'string' || parsed.n.length === 0 || typeof parsed.exp !== 'number') {
      return { valid: false };
    }
    if (!Number.isFinite(parsed.exp) || parsed.exp <= now) return { valid: false };
    return { valid: true, noteId: parsed.n, expiresAt: parsed.exp };
  } catch {
    return { valid: false };
  }
}
