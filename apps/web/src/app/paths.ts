/**
 * 路由常量与回流目标解析。
 *
 * 登录成功后的跳转目标来自 ?returnTo=，必须限制为站内绝对路径：
 * 挡住 "//evil.example"（协议相对）、"https://…"（绝对地址）和指回登录页本身的循环跳转。
 */

export const LOGIN_PATH = '/login';
export const HOME_PATH = '/';

const MAX_RETURN_TO_LENGTH = 2048;

export function resolveReturnTo(raw: string | null): string {
  if (raw === null || raw.length === 0 || raw.length > MAX_RETURN_TO_LENGTH) {
    return HOME_PATH;
  }
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) {
    return HOME_PATH;
  }
  if (raw === LOGIN_PATH || raw.startsWith(`${LOGIN_PATH}?`)) {
    return HOME_PATH;
  }
  return raw;
}

export function buildLoginPath(returnTo: string): string {
  const params = new URLSearchParams({ returnTo });
  return `${LOGIN_PATH}?${params.toString()}`;
}
