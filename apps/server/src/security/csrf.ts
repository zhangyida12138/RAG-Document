/**
 * CSRF：签名双提交（docs/auth-design.md §4）。
 *
 *   token = `<nonceBase64Url>.<sigBase64Url>`
 *   nonce = 16 字节随机数
 *   sig   = base64url( HMAC-SHA256(CSRF_SECRET, nonce)[0..16] )
 *
 * 签名让攻击者无法在自己注入的 Cookie 上伪造匹配的请求头，弥补纯双提交的缺陷。
 */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const CSRF_NONCE_BYTES = 16;
export const CSRF_SIGNATURE_BYTES = 16;

function sign(secret: string, nonce: string): string {
  return createHmac('sha256', secret).update(nonce, 'utf8').digest().subarray(0, CSRF_SIGNATURE_BYTES).toString('base64url');
}

export function issueCsrfToken(secret: string): string {
  const nonce = randomBytes(CSRF_NONCE_BYTES).toString('base64url');
  return `${nonce}.${sign(secret, nonce)}`;
}

/** 校验结构、长度与签名；任何异常都返回 false。 */
export function verifyCsrfToken(token: string, secret: string): boolean {
  const separator = token.indexOf('.');
  if (separator <= 0) return false;
  const nonce = token.slice(0, separator);
  const signature = token.slice(separator + 1);
  if (nonce.length === 0 || signature.length === 0) return false;
  if (Buffer.from(nonce, 'base64url').byteLength !== CSRF_NONCE_BYTES) return false;
  const expected = Buffer.from(sign(secret, nonce), 'utf8');
  const actual = Buffer.from(signature, 'utf8');
  if (expected.byteLength !== actual.byteLength) return false;
  return timingSafeEqual(expected, actual);
}

/** 常量时间字符串比较（长度不同直接判否）。 */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.byteLength !== right.byteLength) return false;
  return timingSafeEqual(left, right);
}
