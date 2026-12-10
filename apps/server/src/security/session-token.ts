/**
 * 会话令牌：32 字节随机数（base64url）只下发到 Cookie，
 * 数据库只保存 HMAC-SHA256(SESSION_SECRET, token) 的 hex 摘要。
 */

import { createHmac, randomBytes } from 'node:crypto';

export const SESSION_TOKEN_BYTES = 32;

export function generateSessionToken(): string {
  return randomBytes(SESSION_TOKEN_BYTES).toString('base64url');
}

export function digestSessionToken(token: string, secret: string): string {
  return createHmac('sha256', secret).update(token, 'utf8').digest('hex');
}
