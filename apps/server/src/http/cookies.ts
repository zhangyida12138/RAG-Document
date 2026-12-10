/** Cookie 解析与序列化（只实现本项目用到的属性子集）。 */

export type SameSitePolicy = 'Lax' | 'Strict' | 'None';

export type CookieOptions = {
  path?: string;
  maxAgeSeconds?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: SameSitePolicy;
};

/** 解析 Cookie 请求头；重复同名只保留第一个。 */
export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (header === undefined || header.length === 0) return result;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator <= 0) continue;
    const name = part.slice(0, separator).trim();
    if (name.length === 0 || Object.hasOwn(result, name)) continue;
    let value = part.slice(separator + 1).trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1);
    }
    result[name] = value;
  }
  return result;
}

export function serializeCookie(name: string, value: string, options: CookieOptions = {}): string {
  const segments = [`${name}=${value}`, `Path=${options.path ?? '/'}`];
  if (options.maxAgeSeconds !== undefined) {
    segments.push(`Max-Age=${Math.trunc(options.maxAgeSeconds)}`);
  }
  if (options.sameSite !== undefined) {
    segments.push(`SameSite=${options.sameSite}`);
  }
  if (options.httpOnly === true) {
    segments.push('HttpOnly');
  }
  if (options.secure === true) {
    segments.push('Secure');
  }
  return segments.join('; ');
}

/** 生成删除 Cookie 的 Set-Cookie 值（Max-Age=0）。 */
export function serializeExpiredCookie(name: string, options: CookieOptions = {}): string {
  return serializeCookie(name, '', { ...options, maxAgeSeconds: 0 });
}
