/**
 * 测试辅助：启动一个真实监听 127.0.0.1:0 的 app 实例 + 简易 Cookie 罐。
 * 每个用例独立实例，teardown 关闭 server，避免端口与状态泄漏。
 */

import { createApp } from '../src/app.ts';
import type { CreatedApp } from '../src/app.ts';
import type { AppConfig } from '../src/config.ts';
import { loadConfig } from '../src/config.ts';
import { createMemoryStores } from '../src/store/memory.ts';
import type { Stores } from '../src/store/types.ts';

export const TEST_PASSWORD = 'correct-horse-battery';
export const TEST_SESSION_SECRET = 'test-session-secret-0123456789';
export const TEST_ALLOWED_ORIGIN = 'http://localhost:5173';

export type CookieJar = {
  get: (name: string) => string | undefined;
  /** 组装 Cookie 请求头；空罐返回 undefined。 */
  header: () => string | undefined;
  absorb: (response: Response) => void;
  clear: () => void;
};

export function createCookieJar(): CookieJar {
  const values = new Map<string, string>();
  return {
    get: (name) => values.get(name),
    header: () =>
      values.size === 0
        ? undefined
        : [...values.entries()].map(([name, value]) => `${name}=${value}`).join('; '),
    absorb(response) {
      for (const raw of response.headers.getSetCookie()) {
        const pair = raw.split(';')[0];
        if (pair === undefined) continue;
        const separator = pair.indexOf('=');
        if (separator <= 0) continue;
        const name = pair.slice(0, separator).trim();
        const value = pair.slice(separator + 1).trim();
        const expired = /max-age=0(\D|$)/i.test(raw);
        if (expired || value.length === 0) {
          values.delete(name);
          continue;
        }
        values.set(name, value);
      }
    },
    clear() {
      values.clear();
    },
  };
}

export function createTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const base = loadConfig({
    NODE_ENV: 'test',
    SESSION_SECRET: TEST_SESSION_SECRET,
    ALLOWED_ORIGINS: TEST_ALLOWED_ORIGIN,
  });
  return { ...base, ...overrides };
}

export type RequestOptions = {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  origin?: string;
};

export type TestServer = {
  app: CreatedApp;
  config: AppConfig;
  stores: Stores;
  baseUrl: string;
  jar: CookieJar;
  request: (path: string, options?: RequestOptions) => Promise<Response>;
  /** GET /api/auth/csrf（若罐中已有则复用），返回当前 rag_csrf 值。 */
  ensureCsrf: () => Promise<string>;
  close: () => Promise<void>;
};

export async function createTestServer(
  options: { config?: Partial<AppConfig>; stores?: Stores } = {},
): Promise<TestServer> {
  const config = createTestConfig(options.config);
  const stores = options.stores ?? createMemoryStores();
  const app = createApp({ config, stores });

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => {
      reject(error);
    };
    app.server.once('error', onError);
    app.server.listen(0, '127.0.0.1', () => {
      app.server.off('error', onError);
      resolve();
    });
  });

  const address = app.server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('无法获取测试服务器的监听地址');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const jar = createCookieJar();

  async function request(path: string, requestOptions: RequestOptions = {}): Promise<Response> {
    const headers: Record<string, string> = { ...requestOptions.headers };
    const cookieHeader = jar.header();
    if (cookieHeader !== undefined && headers['cookie'] === undefined) {
      headers['cookie'] = cookieHeader;
    }
    if (requestOptions.origin !== undefined) {
      headers['origin'] = requestOptions.origin;
    }
    let body: string | undefined;
    if (requestOptions.body !== undefined) {
      body =
        typeof requestOptions.body === 'string' ? requestOptions.body : JSON.stringify(requestOptions.body);
      if (headers['content-type'] === undefined) {
        headers['content-type'] = 'application/json';
      }
    }
    const response = await fetch(`${baseUrl}${path}`, {
      method: requestOptions.method ?? 'GET',
      headers,
      body,
    });
    jar.absorb(response);
    return response;
  }

  async function ensureCsrf(): Promise<string> {
    let token = jar.get('rag_csrf');
    if (token === undefined) {
      await request('/api/auth/csrf');
      token = jar.get('rag_csrf');
    }
    if (token === undefined) {
      throw new Error('未能获取 CSRF token');
    }
    return token;
  }

  return {
    app,
    config,
    stores,
    baseUrl,
    jar,
    request,
    ensureCsrf,
    close: () => app.close(),
  };
}
