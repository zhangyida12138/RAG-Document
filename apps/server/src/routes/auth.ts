/**
 * 认证路由：CSRF 下发、注册、登录、登出、当前会话。
 * 端点与错误码见 docs/auth-design.md §3，校验一律复用 @ragdoc/contracts。
 */

import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  checkDisplayName,
  type FieldError,
  ERROR_CODES,
  SESSION_COOKIE_NAME,
  normalizeEmail,
  validateLogin,
  validateRegister,
} from '@ragdoc/contracts';
import type { AuthResponse, CsrfResponse, PublicUser } from '@ragdoc/contracts';
import type { AppConfig } from '../config.ts';
import type { RequestContext } from '../http/context.ts';
import type { CookieOptions } from '../http/cookies.ts';
import { serializeCookie, serializeExpiredCookie } from '../http/cookies.ts';
import { HttpError, errors } from '../http/errors.ts';
import { readJsonBody, sendJson } from '../http/json.ts';
import { issueCsrfToken } from '../security/csrf.ts';
import { hashPassword, verifyPassword } from '../security/password.ts';
import { digestSessionToken, generateSessionToken } from '../security/session-token.ts';
import { EmailTakenError } from '../store/types.ts';
import type { SessionRecord, UserRecord } from '../store/types.ts';

/** last_used_at 的写库节流窗口：超过 60 秒才更新，避免每请求写库。 */
const LAST_USED_REFRESH_MS = 60_000;

export type SessionResponse = {
  user: PublicUser;
  session: {
    id: string;
    createdAt: string;
    lastUsedAt: string;
    expiresAt: string;
  };
};

export function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    ...(user.bio && { bio: user.bio }),
    ...(user.avatarKey && { avatarKey: user.avatarKey }),
    createdAt: user.createdAt.toISOString(),
  };
}

function sessionCookieOptions(config: AppConfig): CookieOptions {
  return {
    path: '/',
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'Lax',
    maxAgeSeconds: Math.floor(config.sessionTtlMs / 1000),
  };
}

function csrfCookieOptions(config: AppConfig): CookieOptions {
  return {
    path: '/',
    // 前端需要读取后回填 X-CSRF-Token，因此非 HttpOnly。
    httpOnly: false,
    secure: config.cookieSecure,
    sameSite: 'Lax',
  };
}

/** 停用账号的会话无效；仅在快照足够旧时更新 last_used_at。 */
export async function requireSession(
  ctx: RequestContext,
): Promise<{ user: UserRecord; session: SessionRecord }> {
  const token = ctx.cookies[SESSION_COOKIE_NAME];
  if (typeof token !== 'string' || token.length === 0) {
    throw errors.unauthenticated();
  }
  const digest = digestSessionToken(token, ctx.config.sessionSecret);
  const session = await ctx.stores.sessions.findByTokenDigest(digest);
  if (session === undefined || session.revokedAt !== null || session.expiresAt.getTime() <= ctx.now) {
    throw errors.unauthenticated();
  }
  const user = await ctx.stores.users.findById(session.userId);
  if (user === undefined || user.status !== 'active') {
    throw errors.unauthenticated();
  }
  ctx.actor = user.id;
  if (ctx.now - session.lastUsedAt.getTime() > LAST_USED_REFRESH_MS) {
    const touchedAt = new Date(ctx.now);
    await ctx.stores.sessions.touchLastUsed(session.id, touchedAt);
    return { user, session: { ...session, lastUsedAt: touchedAt } };
  }
  return { user, session };
}

/** GET /api/auth/csrf：下发签名 CSRF token（同时写入 rag_csrf Cookie）。 */
export function handleCsrfToken(ctx: RequestContext): void {
  const csrfToken = issueCsrfToken(ctx.config.csrfSecret);
  const body: CsrfResponse = { csrfToken };
  sendJson(ctx.res, 200, body, {
    'set-cookie': [serializeCookie(CSRF_COOKIE_NAME, csrfToken, csrfCookieOptions(ctx.config))],
  });
}

/** 建立会话：原始令牌只进 Cookie，库里只落 HMAC 摘要。 */
async function createSession(ctx: RequestContext, user: UserRecord): Promise<{ token: string }> {
  const token = generateSessionToken();
  await ctx.stores.sessions.create({
    userId: user.id,
    tokenDigest: digestSessionToken(token, ctx.config.sessionSecret),
    userAgent: readUserAgent(ctx),
    deviceLabel: readDeviceLabel(ctx),
    createdAt: new Date(ctx.now),
    expiresAt: new Date(ctx.now + ctx.config.sessionTtlMs),
  });
  return { token };
}

function readUserAgent(ctx: RequestContext): string | null {
  const raw = ctx.req.headers['user-agent'];
  if (typeof raw !== 'string' || raw.trim().length === 0) return null;
  return raw.slice(0, 512);
}

/** 设备标签按 User-Agent 粗分类，供后续会话列表与「撤销指定设备」使用。 */
function readDeviceLabel(ctx: RequestContext): string | null {
  const raw = ctx.req.headers['user-agent'];
  if (typeof raw !== 'string' || raw.trim().length === 0) return null;
  if (/Edg\//.test(raw)) return 'Edge';
  if (/OPR\//.test(raw)) return 'Opera';
  if (/Firefox\//.test(raw)) return 'Firefox';
  if (/Chrome\//.test(raw)) return 'Chrome';
  if (/Safari\//.test(raw)) return 'Safari';
  if (/curl\//i.test(raw)) return 'curl';
  return '未识别客户端';
}

function setSessionCookie(ctx: RequestContext, token: string): string[] {
  return [serializeCookie(SESSION_COOKIE_NAME, token, sessionCookieOptions(ctx.config))];
}

function peekEmail(payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return undefined;
  const value = (payload as Record<string, unknown>)['email'];
  return typeof value === 'string' ? normalizeEmail(value) : undefined;
}

let dummyHashPromise: Promise<string> | undefined;

/** 邮箱不存在时也跑一次 scrypt，避免用响应时间探测账号是否存在。 */
function getDummyHash(): Promise<string> {
  dummyHashPromise ??= hashPassword('timing-equalizer-placeholder');
  return dummyHashPromise;
}

/** POST /api/auth/register */
export async function handleRegister(ctx: RequestContext): Promise<void> {
  const registerLimit = ctx.limiter.consume(
    `register:ip:${ctx.clientIp}`,
    ctx.config.rateLimit.registerIp,
    ctx.now,
  );
  if (!registerLimit.allowed) {
    throw errors.rateLimited(registerLimit.retryAfterSeconds);
  }

  const payload = await readJsonBody(ctx.req, ctx.config.bodyLimitBytes);
  const validation = validateRegister(payload);
  if (!validation.ok) {
    throw errors.validation('注册信息校验未通过', validation.errors);
  }

  const { email, password, displayName } = validation.value;
  const passwordHash = await hashPassword(password);

  let user: UserRecord;
  try {
    user = await ctx.stores.users.create({ email, passwordHash, displayName });
  } catch (error) {
    if (error instanceof EmailTakenError) {
      throw new HttpError(409, ERROR_CODES.emailTaken, '该邮箱已被注册');
    }
    throw error;
  }

  const { token } = await createSession(ctx, user);
  const body: AuthResponse = { user: toPublicUser(user) };
  sendJson(ctx.res, 201, body, { 'set-cookie': setSessionCookie(ctx, token) });
}

/** POST /api/auth/login */
export async function handleLogin(ctx: RequestContext): Promise<void> {
  // 限流必须在 scrypt 之前：先按 IP，再按账号。
  const ipLimit = ctx.limiter.consume(`login:ip:${ctx.clientIp}`, ctx.config.rateLimit.loginIp, ctx.now);
  if (!ipLimit.allowed) {
    throw errors.rateLimited(ipLimit.retryAfterSeconds);
  }

  const payload = await readJsonBody(ctx.req, ctx.config.bodyLimitBytes);
  const accountKey = peekEmail(payload);
  if (accountKey !== undefined && accountKey.length > 0) {
    const accountLimit = ctx.limiter.consume(
      `login:account:${accountKey}`,
      ctx.config.rateLimit.loginAccount,
      ctx.now,
    );
    if (!accountLimit.allowed) {
      throw errors.rateLimited(accountLimit.retryAfterSeconds);
    }
  }

  const validation = validateLogin(payload);
  if (!validation.ok) {
    throw errors.validation('登录信息校验未通过', validation.errors);
  }

  const user = await ctx.stores.users.findByEmail(validation.value.email);
  if (user === undefined) {
    await verifyPassword(validation.value.password, await getDummyHash());
    throw errors.invalidCredentials();
  }
  const passwordOk = await verifyPassword(validation.value.password, user.passwordHash);
  if (!passwordOk) {
    throw errors.invalidCredentials();
  }
  await finishLogin(ctx, user);
}

export async function finishLogin(ctx: RequestContext, user: UserRecord) {
  if (user.status !== 'active') throw errors.accountDisabled();
  const { token } = await createSession(ctx, user);
  const body: AuthResponse = { user: toPublicUser(user) };
  sendJson(ctx.res, 200, body, { 'set-cookie': setSessionCookie(ctx, token) });
}

/** POST /api/auth/logout：撤销当前会话并清除 Cookie。 */
export async function handleLogout(ctx: RequestContext): Promise<void> {
  const { session } = await requireSession(ctx);
  await ctx.stores.sessions.revoke(session.id, new Date(ctx.now));
  sendJson(
    ctx.res,
    200,
    { ok: true },
    {
      'set-cookie': [
        serializeExpiredCookie(SESSION_COOKIE_NAME, sessionCookieOptions(ctx.config)),
        serializeExpiredCookie(CSRF_COOKIE_NAME, csrfCookieOptions(ctx.config)),
      ],
    },
  );
}

/** GET /api/auth/session */
export async function handleGetSession(ctx: RequestContext): Promise<void> {
  const { user, session } = await requireSession(ctx);
  const body: SessionResponse = {
    user: toPublicUser(user),
    session: {
      id: session.id,
      createdAt: session.createdAt.toISOString(),
      lastUsedAt: session.lastUsedAt.toISOString(),
      expiresAt: session.expiresAt.toISOString(),
    },
  };
  sendJson(ctx.res, 200, body);
}

export { CSRF_COOKIE_NAME, CSRF_HEADER_NAME, SESSION_COOKIE_NAME };

export async function updateProfile(ctx: RequestContext) {
  const { user } = await requireSession(ctx);
  const pool = ctx.stores.mysql;
  if (!pool) throw errors.notFound('个人资料');
  const payload = await readJsonBody(ctx.req, 96000);
  if (!payload || typeof payload !== 'object') throw errors.validation('资料格式错误', []);
  const { displayName, avatar, bio } = payload as Record<string, unknown>;
  const fields: FieldError[] = [];
  const name = checkDisplayName(typeof displayName === 'string' ? displayName : undefined, fields);
  if (!name) throw errors.validation(fields[0]!.message, fields);
  if (bio !== undefined && (typeof bio !== 'string' || bio.length > 200))
    throw errors.validation('个人简介最多 200 个字符', []);
  let image: Buffer | undefined;
  if (avatar !== undefined && avatar !== null) {
    const prefix = 'data:image/jpeg;base64,';
    if (typeof avatar !== 'string' || !avatar.startsWith(prefix)) throw errors.validation('头像格式错误', []);
    image = Buffer.from(avatar.slice(prefix.length), 'base64');
    if (image.length > 65535 || image.length < 16 || image.readUIntBE(0, 3) !== 0xffd8ff ||
        image.readUInt16BE(image.length - 2) !== 0xffd9)
      throw errors.validation('头像格式错误或图片过大', []);
  }
  const db = await pool.getConnection();
  try {
    await db.beginTransaction();
    await db.execute('UPDATE users SET display_name=?,updated_at=UTC_TIMESTAMP(3) WHERE id=?', [name, user.id]);
    if (typeof bio === 'string') {
      await db.execute('INSERT INTO user_profiles(user_id,bio) VALUES(?,?) ON DUPLICATE KEY UPDATE bio=?',
        [user.id,bio.trim(),bio.trim()]);
    }
    if (image) {
      await db.execute(`INSERT INTO user_avatars (user_id,avatar_key,image) VALUES (?,UUID(),?)
        ON DUPLICATE KEY UPDATE avatar_key=UUID(),image=?`, [user.id, image, image]);
    } else if (avatar === null) {
      await db.execute('DELETE FROM user_avatars WHERE user_id=?', [user.id]);
    }
    await db.commit();
  } catch (error) {
    await db.rollback();
    throw error;
  } finally {
    db.release();
  }
  sendJson(ctx.res, 200, { user: toPublicUser((await ctx.stores.users.findById(user.id))!) });
}

export async function getAvatar(ctx: RequestContext) {
  await requireSession(ctx);
  const key = ctx.url.searchParams.get('key');
  if (!key || key.length !== 36 || !ctx.stores.mysql) throw errors.notFound('头像');
  const [rows] = await ctx.stores.mysql.execute<import('mysql2/promise').RowDataPacket[]>(
    'SELECT image FROM user_avatars WHERE avatar_key=?', [key]);
  if (!rows[0]) throw errors.notFound('头像');
  ctx.res.writeHead(200, { 'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, max-age=3600' });
  ctx.res.end(rows[0].image);
}

export async function changePassword(ctx: RequestContext) {
  const { user, session } = await requireSession(ctx);
  const db = ctx.stores.mysql;
  if (!db) throw errors.notFound('账号设置');
  const limit = ctx.limiter.consume(
    'change-password:' + user.id,
    { limit: 8, windowMs: 15 * 60000 },
    ctx.now,
  );
  if (!limit.allowed) throw errors.rateLimited(limit.retryAfterSeconds);
  const data = await readJsonBody(ctx.req, 4096);
  if (!data || typeof data !== 'object') throw errors.validation('请填写完整信息', []);
  const { current, password } = data as Record<string, unknown>;
  if (
    typeof current !== 'string' ||
    typeof password !== 'string' ||
    !validateLogin({ email: user.email, password }).ok ||
    password === current
  )
    throw errors.validation('请使用与当前密码不同的 10 至 200 位密码', []);
  if (!(await verifyPassword(current, user.passwordHash))) throw errors.validation('当前密码不正确', []);
  const hash = await hashPassword(password);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [result] = await conn.execute<import('mysql2/promise').ResultSetHeader>(
      "UPDATE users SET password_hash=?,updated_at=UTC_TIMESTAMP(3) WHERE id=? AND password_hash=? AND status='active'",
      [hash, user.id, user.passwordHash],
    );
    if (!result.affectedRows) throw errors.unauthenticated();
    await conn.execute(
      'UPDATE sessions SET revoked_at=UTC_TIMESTAMP(3) WHERE user_id=? AND id<>? AND revoked_at IS NULL',
      [user.id, session.id],
    );
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  sendJson(ctx.res, 200, { ok: true });
}
