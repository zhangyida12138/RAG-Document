/**
 * 环境变量读取与校验，见 docs/auth-design.md §7。
 *
 * 所有可调项（限流阈值、时钟、TTL、Cookie 属性）都集中在 AppConfig 上，
 * 测试通过 createApp({ config }) 注入，不需要改环境变量。
 */

import type { RateLimitRule } from './security/rate-limit.ts';

import { registeredClients, type Client } from './security/clients.ts';
export type AppConfig = {
  oauthClients?: Client[];
  port: number;
  nodeEnv: string;
  isProduction: boolean;
  adminUserId?: string;
  databaseUrl: string | undefined;
  sessionSecret: string;
  csrfSecret: string;
  allowedOrigins: readonly string[];
  cookieSecure: boolean;
  trustProxy: boolean;
  sessionTtlMs: number;
  bodyLimitBytes: number;
  rateLimit: {
    loginIp: RateLimitRule;
    loginAccount: RateLimitRule;
    registerIp: RateLimitRule;
  };
  /** 当前时间（epoch ms），可在测试中替换为假时钟。 */
  now: () => number;
};

export const DEV_SESSION_SECRET = 'dev-session-secret-do-not-use-in-production';
export const DEFAULT_ALLOWED_ORIGINS: readonly string[] = ['http://localhost:5173', 'http://localhost:3000'];
export const DEFAULT_SESSION_TTL_DAYS = 7;
export const DEFAULT_BODY_LIMIT_BYTES = 32 * 1024;

export const LOGIN_RATE_LIMIT: RateLimitRule = { limit: 10, windowMs: 15 * 60 * 1000 };
export const REGISTER_RATE_LIMIT: RateLimitRule = { limit: 5, windowMs: 60 * 60 * 1000 };

type EnvLike = Record<string, string | undefined>;

function readString(env: EnvLike, key: string): string | undefined {
  const value = env[key];
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

function readInt(env: EnvLike, key: string, fallback: number): number {
  const raw = readString(env, key);
  if (raw === undefined) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`环境变量 ${key} 必须是 >= 0 的整数，实际为 "${raw}"`);
  }
  return parsed;
}

function readBool(env: EnvLike, key: string, fallback: boolean): boolean {
  const raw = readString(env, key)?.toLowerCase();
  if (raw === undefined) return fallback;
  if (raw === 'true' || raw === '1' || raw === 'yes') return true;
  if (raw === 'false' || raw === '0' || raw === 'no') return false;
  throw new Error(`环境变量 ${key} 必须是 true/false，实际为 "${raw}"`);
}

export function databaseUrl(env: EnvLike): string | undefined {
  const explicit = readString(env, 'DATABASE_URL');
  const password = readString(env, 'MYSQL_PASSWORD');
  if (explicit || !password) return explicit;
  return `mysql://ragdoc:${encodeURIComponent(password)}@127.0.0.1:${readInt(env, 'MYSQL_PORT', 3307)}/ragdoc`;
}

export function loadConfig(env: EnvLike = process.env): AppConfig {
  const nodeEnv = readString(env, 'NODE_ENV') ?? 'development';
  const isProduction = nodeEnv === 'production';

  const configuredSecret = readString(env, 'SESSION_SECRET');
  if (isProduction && configuredSecret === undefined) {
    throw new Error('生产环境必须显式提供 SESSION_SECRET');
  }
  const sessionSecret = configuredSecret ?? DEV_SESSION_SECRET;
  const csrfSecret = readString(env, 'CSRF_SECRET') ?? `${sessionSecret}:csrf`;

  const allowedOrigins = readString(env, 'ALLOWED_ORIGINS')?.split(',').map((item) => item.trim()).filter((item) => item.length > 0) ?? DEFAULT_ALLOWED_ORIGINS;

  const oauthClients = registeredClients(env.OAUTH_CLIENTS);
  if (oauthClients.length && isProduction && !allowedOrigins[0]?.startsWith('https://')) {
    throw Error('OAuth 生产环境的首个 ALLOWED_ORIGINS 必须是 HTTPS 地址');
  }
  const sessionTtlDays = readInt(env, 'SESSION_TTL_DAYS', DEFAULT_SESSION_TTL_DAYS);

  return {
    port: readInt(env, 'PORT', 3000),
    nodeEnv,
    isProduction,
    adminUserId: readString(env,'ADMIN_USER_ID'),
    databaseUrl: databaseUrl(env),
    sessionSecret,
    csrfSecret,
    allowedOrigins,
    oauthClients,
    cookieSecure: readBool(env, 'COOKIE_SECURE', isProduction),
    trustProxy: readBool(env, 'TRUST_PROXY', false),
    sessionTtlMs: sessionTtlDays * 24 * 60 * 60 * 1000,
    bodyLimitBytes: DEFAULT_BODY_LIMIT_BYTES,
    rateLimit: {
      loginIp: LOGIN_RATE_LIMIT,
      loginAccount: LOGIN_RATE_LIMIT,
      registerIp: REGISTER_RATE_LIMIT,
    },
    now: () => Date.now(),
  };
}
