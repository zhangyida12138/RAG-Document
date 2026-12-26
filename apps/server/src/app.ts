import { comments } from './routes/comments.ts';
import { oauthRoutes, tokenPaths } from './routes/oauth.ts';
import { openRoutes } from './routes/open.ts';
import { versions } from './routes/versions.ts';
import { uploadMedia, readMedia } from './routes/media.ts';
import { handleSearch } from './routes/search.ts';
import { backlinks } from './routes/backlinks.ts';
import { handleLinkPreview } from './routes/linkPreview.ts';
import { unpackArchive } from './routes/unpack.ts';
import { library } from './routes/library.ts';
import { favorites } from './routes/favorites.ts';
import { changePassword, updateProfile, getAvatar } from './routes/auth.ts';
import { identity } from './routes/identity.ts';
import { logFailure } from './http/log.ts';
import { changeNode } from './routes/nodes.ts';
import { admin } from './routes/admin.ts';
import { spaces } from './routes/spaces.ts';
import { team } from './routes/team.ts';
import { attachLive } from './live.ts';
/**
 * 组装：config + stores + 限流器 + 路由 → http.Server。
 *
 * createApp 不自己 listen，测试与 index.ts 各自负责监听（127.0.0.1:0 / config.port）。
 */

import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME } from '@ragdoc/contracts';
import type { AppConfig } from './config.ts';
import { loadConfig } from './config.ts';
import { parseCookieHeader } from './http/cookies.ts';
import type { RequestContext } from './http/context.ts';
import { HttpError, errors } from './http/errors.ts';
import { sendError, sendJson } from './http/json.ts';
import { createRouter } from './http/router.ts';
import type { Route } from './http/router.ts';
import {
  handleCsrfToken,
  handleGetSession,
  handleLogin,
  handleLogout,
  handleRegister,
} from './routes/auth.ts';
import {
  handleCreateNote,
  handleDeleteNote,
  handleGetNote,
  handleListNotes,
  handleMoveNote,
  handleUpdateNote,
} from './routes/notes.ts';
import { handleIssueShareLink, handleClaimShare } from './routes/share.ts';
import { safeEqual, verifyCsrfToken } from './security/csrf.ts';
import { FixedWindowRateLimiter } from './security/rate-limit.ts';
import { createStores } from './store/index.ts';
import type { Stores } from './store/types.ts';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export type CreateAppOptions = {
  config?: AppConfig;
  stores?: Stores;
  limiter?: FixedWindowRateLimiter;
};

export type CreatedApp = {
  server: Server;
  config: AppConfig;
  stores: Stores;
  close: () => Promise<void>;
};

const ROUTES: readonly Route[] = [
  ...oauthRoutes,
  ...openRoutes,
  ...['GET', 'POST'].map(method => ({
    method, pathname: '/mcp',
    handler: async function mcp(ctx: RequestContext) {
      await (await import('./routes/mcp.ts')).handleMcp(ctx);
    },
  })),
  { method: 'GET', pathname: '/api/auth/identity', handler: identity },
  { method: 'POST', pathname: '/api/auth/identity', handler: identity },
  { method: 'POST', pathname: '/api/import/unpack', handler: unpackArchive },
  { method: 'POST', pathname: '/api/auth/password', handler: changePassword },
  { method: 'POST', pathname: '/api/auth/profile', handler: updateProfile },
  { method: 'GET', pathname: '/api/auth/avatar', handler: getAvatar },
  ...['GET', 'POST'].map((method) => ({ method, pathname: '/api/library', handler: library })),
  ...['GET', 'POST'].map((method) => ({ method, pathname: '/api/favorites', handler: favorites })),
  ...['GET', 'POST'].map((method) => ({ method, pathname: '/api/admin', handler: admin })),
  ...['/api/spaces', '/api/spaces/:id'].flatMap((pathname) =>
    ['GET', 'POST'].map((method) => ({ method, pathname, handler: spaces })),
  ),
  ...['/api/devices', '/api/trash', '/api/notes/:id/members'].flatMap((pathname) =>
    ['GET', 'POST'].map((method) => ({ method, pathname, handler: team })),
  ),
  { method: 'POST', pathname: '/api/nodes', handler: changeNode },
  { method: 'DELETE', pathname: '/api/notes/:id', handler: handleDeleteNote },
  { method: 'GET', pathname: '/api/health', handler: handleHealth },
  { method: 'GET', pathname: '/api/auth/csrf', handler: handleCsrfToken },
  { method: 'POST', pathname: '/api/auth/register', handler: handleRegister },
  { method: 'POST', pathname: '/api/auth/login', handler: handleLogin },
  { method: 'POST', pathname: '/api/auth/logout', handler: handleLogout },
  { method: 'GET', pathname: '/api/auth/session', handler: handleGetSession },
  { method: 'POST', pathname: '/api/link-preview', handler: handleLinkPreview },
  { method: 'POST', pathname: '/api/note-search', handler: handleSearch },
  { method: 'GET', pathname: '/api/notes', handler: handleListNotes },
  { method: 'GET', pathname: '/api/notes/:id/comments', handler: comments },
  { method: 'GET', pathname: '/api/notes/:id/backlinks', handler: backlinks },
  { method: 'POST', pathname: '/api/notes/:id/comments', handler: comments },
  { method: 'PATCH', pathname: '/api/notes/:id/comments', handler: comments },
  { method: 'GET', pathname: '/api/notes/:id/versions', handler: versions },
  { method: 'POST', pathname: '/api/notes/:id/versions', handler: versions },
  { method: 'POST', pathname: '/api/notes/:id/media', handler: uploadMedia },
  { method: 'GET', pathname: '/api/media/:id', handler: readMedia },
  { method: 'POST', pathname: '/api/notes', handler: handleCreateNote },
  { method: 'POST', pathname: '/api/share', handler: handleIssueShareLink },
  { method: 'POST', pathname: '/api/share/:token', handler: handleClaimShare },
  { method: 'GET', pathname: '/api/notes/:id', handler: handleGetNote },
  { method: 'PATCH', pathname: '/api/notes/:id', handler: handleUpdateNote },
  // 中段静态段 + 单段参数：移动（同级重排 / 缩进）单独一条路径，避免和保存语义混在一起
  { method: 'PATCH', pathname: '/api/notes/:id/tree', handler: handleMoveNote },
];

function handleHealth(ctx: RequestContext): void {
  sendJson(ctx.res, 200, { status: 'ok' });
}

function parseClientIp(req: IncomingMessage, config: AppConfig): string {
  if (config.trustProxy) {
    const forwarded = req.headers['x-forwarded-for'];
    const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    if (typeof raw === 'string' && raw.length > 0) {
      const first = raw.split(',')[0]?.trim();
      if (first !== undefined && first.length > 0) return first;
    }
  }
  return req.socket.remoteAddress ?? 'unknown';
}

/**
 * 非安全方法的前置校验：先 Origin（浏览器来源白名单），再 CSRF 双提交。
 * 无 Origin 的非浏览器客户端仍需通过 CSRF 校验。
 */
function guardUnsafeRequest(req: IncomingMessage, cookies: Record<string, string>, config: AppConfig): void {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.length > 0 && !config.allowedOrigins.includes(origin)) {
    throw errors.originNotAllowed(origin);
  }

  const cookieToken = cookies[CSRF_COOKIE_NAME];
  const headerRaw = req.headers[CSRF_HEADER_NAME];
  const headerToken = Array.isArray(headerRaw) ? headerRaw[0] : headerRaw;
  if (
    typeof cookieToken !== 'string' ||
    cookieToken.length === 0 ||
    typeof headerToken !== 'string' ||
    headerToken.length === 0
  ) {
    throw errors.csrfInvalid();
  }
  if (!safeEqual(cookieToken, headerToken)) {
    throw errors.csrfInvalid();
  }
  if (!verifyCsrfToken(cookieToken, config.csrfSecret)) {
    throw errors.csrfInvalid();
  }
}

export function createApp(options: CreateAppOptions = {}): CreatedApp {
  const config = options.config ?? loadConfig();
  const stores = options.stores ?? createStores(config);
  const limiter = options.limiter ?? new FixedWindowRateLimiter();
  const router = createRouter(ROUTES);

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let context: RequestContext | undefined;
    let route = 'unmatched';
    try {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      const method = (req.method ?? 'GET').toUpperCase();
      const cookies = parseCookieHeader(req.headers.cookie);
      const bearerOnly = method === 'POST' && (tokenPaths.includes(url.pathname) || url.pathname === '/mcp');
      if (!SAFE_METHODS.has(method) && !bearerOnly) {
        guardUnsafeRequest(req, cookies, config);
      }
      const match = router.match(method, url.pathname);
      if (match.kind === 'not-found') {
        throw errors.notFound(url.pathname);
      }
      if (match.kind === 'method-not-allowed') {
        throw errors.methodNotAllowed(match.allowedMethods);
      }
      const ctx: RequestContext = {
        req,
        res,
        url,
        method,
        cookies,
        params: match.params,
        broadcast: live?.broadcast,
        clientIp: parseClientIp(req, config),
        now: config.now(),
        config,
        stores,
        limiter,
      };
      context = ctx;
      route = method + ' ' + match.handler.name;
      await match.handler(ctx);
    } catch (error) {
      const failure = error instanceof HttpError ? error : errors.internal();
      const requestId = logFailure(error, route, failure.status, context?.actor);
      if (res.headersSent) {
        res.end();
        return;
      }
      res.setHeader('x-request-id', requestId);
      const path = context?.url.pathname ?? req.url?.split('?')[0] ?? '';
      if (path.startsWith('/api/open/') || tokenPaths.includes(path) || path === '/mcp') {
        for (const [name, value] of Object.entries(failure.headers ?? {})) res.setHeader(name, value);
        const codes: Record<number, string> = {
          400: 'invalid_request', 401: 'invalid_token', 403: 'forbidden',
          404: 'not_found', 405: 'method_not_allowed', 409: 'version_conflict', 413: 'invalid_request', 429: 'rate_limited',
        };
        return sendJson(res, failure.status, { error: codes[failure.status] ?? 'server_error', requestId });
      }
      sendError(res, failure);
    }
  }

  const server = createServer((req, res) => {
    void handle(req, res);
  });

  const live = stores.mysql ? attachLive(server, stores.mysql, config) : undefined;
  async function close(): Promise<void> {
    live?.close();
    const closed = new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error === undefined || error === null) {
          resolve();
          return;
        }
        reject(error);
      });
    });
    server.closeAllConnections();
    await closed;
    await stores.close();
  }

  return { server, config, stores, close };
}
