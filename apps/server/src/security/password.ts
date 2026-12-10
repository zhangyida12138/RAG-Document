/**
 * 密码哈希：node:crypto scrypt（N=2^15, r=8, p=1, dkLen=32, salt 16 字节）。
 *
 * 存储格式（参数随哈希串一起保存，便于日后升级）：
 *   scrypt$ln=15,r=8,p=1$<saltBase64Url>$<hashBase64Url>
 */

import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

export const SCRYPT_LOG_N = 15;
export const SCRYPT_R = 8;
export const SCRYPT_P = 1;
export const SALT_BYTES = 16;
export const KEY_BYTES = 32;
/** ln=15 时 Node 默认 maxmem(32MB) 不够，必须显式放宽。 */
export const SCRYPT_MAX_MEM = 64 * 1024 * 1024;

const ALGORITHM = 'scrypt';

function encodeParams(logN: number, r: number, p: number): string {
  return `${ALGORITHM}$ln=${logN},r=${r},p=${p}`;
}

const DEFAULT_PREFIX = encodeParams(SCRYPT_LOG_N, SCRYPT_R, SCRYPT_P);

function derive(password: string, salt: Buffer, logN: number, r: number, p: number): Promise<Buffer> {
  const N = 2 ** logN;
  // maxmem 至少覆盖 scrypt 需要的 128 * N * r 字节，再留冗余。
  const needed = 128 * N * r;
  const maxmem = Math.max(SCRYPT_MAX_MEM, needed * 2);
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEY_BYTES, { N, r, p, maxmem }, (error, key) => {
      if (error !== null) {
        reject(error);
        return;
      }
      resolve(key);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await derive(password, salt, SCRYPT_LOG_N, SCRYPT_R, SCRYPT_P);
  return `${DEFAULT_PREFIX}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

type ParsedHash = {
  logN: number;
  r: number;
  p: number;
  salt: Buffer;
  key: Buffer;
};

export function parsePasswordHash(stored: string): ParsedHash | undefined {
  const segments = stored.split('$');
  if (segments.length !== 4) return undefined;
  const [algorithm, params, saltSegment, keySegment] = segments;
  if (algorithm !== ALGORITHM || params === undefined || saltSegment === undefined || keySegment === undefined) {
    return undefined;
  }
  const parts = new Map<string, string>();
  for (const pair of params.split(',')) {
    const separator = pair.indexOf('=');
    if (separator <= 0) return undefined;
    parts.set(pair.slice(0, separator).trim(), pair.slice(separator + 1).trim());
  }
  const logN = Number.parseInt(parts.get('ln') ?? '', 10);
  const r = Number.parseInt(parts.get('r') ?? '', 10);
  const p = Number.parseInt(parts.get('p') ?? '', 10);
  if (!Number.isInteger(logN) || !Number.isInteger(r) || !Number.isInteger(p)) return undefined;
  if (logN < 10 || logN > 20 || r < 1 || p < 1) return undefined;
  const salt = Buffer.from(saltSegment, 'base64url');
  const key = Buffer.from(keySegment, 'base64url');
  if (salt.byteLength !== SALT_BYTES || key.byteLength !== KEY_BYTES) return undefined;
  return { logN, r, p, salt, key };
}

/** 校验密码；哈希串格式异常一律视为不匹配（不抛错）。 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parsePasswordHash(stored);
  if (parsed === undefined) return false;
  const key = await derive(password, parsed.salt, parsed.logN, parsed.r, parsed.p);
  const expected = parsed.key;
  if (key.byteLength !== expected.byteLength) return false;
  return timingSafeEqual(key, expected);
}
