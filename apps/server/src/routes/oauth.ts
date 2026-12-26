import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import type { RequestContext as Context } from '../http/context.ts';
import { errors } from '../http/errors.ts';
import { readBytes, readJsonBody, sendJson } from '../http/json.ts';
import { check, policy } from '../security/access.ts';
import { scopes, clientAllows } from '../security/clients.ts';
import { readerEvent, type ReaderIdentity } from '../http/readerAudit.ts';
import { writeLog } from '../http/log.ts';
import type { ReadPath } from '../store/documentReader.ts';
import { requireSession } from './auth.ts';

export { scopes };
const mcpScopes = scopes.filter((scope) => scope !== 'sync:read');
const apiPath = '/api/open/v1';
function resourceFor(ctx: Context, params: URLSearchParams) {
  const base = issuer(ctx);
  const target = params.get('resource') ?? base + apiPath;
  return [base + apiPath, base + '/mcp'].includes(target) ? target : undefined;
}
export const tokenPaths = ['/api/oauth/token', '/api/oauth/revoke'];
const accessSeconds = 900;
const random = () => randomBytes(32).toString('base64url');
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const invalid = () => errors.validation('授权参数无效，请从应用重新发起授权', []);
const clientFor = (ctx: Context, id: string) => ctx.config.oauthClients?.find((c) => c.id === id);
export const issuer = (ctx: Context) => new URL(ctx.config.allowedOrigins[0]!).origin;

function discovery(ctx: Context) {
  const base = issuer(ctx);
  const mcp = ctx.url.pathname.endsWith('/mcp');
  if (ctx.url.pathname.includes('protected-resource'))
    return sendJson(ctx.res, 200, {
      resource: base + (mcp ? '/mcp' : apiPath),
      authorization_servers: [base],
      scopes_supported: mcp ? mcpScopes : scopes,
      bearer_methods_supported: ['header'],
    });
  sendJson(ctx.res, 200, {
    issuer: base,
    authorization_endpoint: base + '/oauth/authorize',
    token_endpoint: base + tokenPaths[0],
    revocation_endpoint: base + tokenPaths[1],
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    scopes_supported: scopes,
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
  });
}

async function spaces(db: Pool, user: string) {
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT s.id,s.name FROM spaces s
    LEFT JOIN space_members m ON m.space_id=s.id AND m.user_id=?
    WHERE s.owner_id=? OR m.user_id IS NOT NULL ORDER BY s.name,s.id`,
    [user, user],
  );
  return [
    { id: 'personal', name: '个人空间（含单篇分享）' },
    ...rows.map((r) => ({ id: String(r.id), name: String(r.name) })),
  ];
}

function unique(params: URLSearchParams) {
  return new Set(params.keys()).size === params.size;
}

async function consent(ctx: Context) {
  const { user } = await requireSession(ctx);
  const db = ctx.stores.mysql;
  if (!db) throw errors.notFound('OAuth 需要 MySQL');
  check(await policy(ctx, user.id), 'read');
  const q = ctx.url.searchParams;
  const client = clientFor(ctx, q.get('client_id') ?? '');
  const challenge = q.get('code_challenge') ?? '';
  const requested = (q.get('scope') ?? '').split(' ');
  const state = q.get('state');
  const resource = resourceFor(ctx, q);
  if (
    !unique(q) ||
    !client ||
    client.redirect !== q.get('redirect_uri') ||
    q.get('response_type') !== 'code' ||
    q.get('code_challenge_method') !== 'S256' ||
    !/^[\w-]{43}$/.test(challenge) ||
    !resource ||
    !clientAllows(client, resource, requested) ||
    new Set(requested).size !== requested.length ||
    (state !== null && state.length > 512)
  )
    throw invalid();
  const available = await spaces(db, user.id);
  if (ctx.method === 'GET')
    return sendJson(ctx.res, 200, {
      name: client.name,
      resource,
      redirect: client.redirect,
      account: user.email,
      userId: user.id,
      scopes: requested,
      spaces: available,
    });
  const body = (await readJsonBody(ctx.req)) as {
    userId?: string;
    allow?: boolean;
    spaces?: string[];
  } | null;
  if (body?.userId !== user.id || typeof body.allow !== 'boolean') throw invalid();
  const target = new URL(client.redirect);
  if (state !== null) target.searchParams.set('state', state);
  if (!body.allow) target.searchParams.set('error', 'access_denied');
  else {
    const ids = body.spaces;
    if (
      !Array.isArray(ids) ||
      !ids.length ||
      new Set(ids).size !== ids.length ||
      ids.some((id) => !available.some((s) => s.id === id))
    )
      throw invalid();
    const code = random();
    await db.execute('DELETE FROM oauth_grants WHERE expires_at<=? LIMIT 50', [new Date(ctx.now)]);
    await db.execute(
      `INSERT INTO oauth_grants
      (id,user_id,client_id,redirect_uri,scope,spaces,challenge,code_hash,created_at,expires_at,resource)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        randomUUID(),
        user.id,
        client.id,
        client.redirect,
        requested.join(' '),
        JSON.stringify(ids),
        challenge,
        hash(code),
        new Date(ctx.now),
        new Date(ctx.now + 120000),
        resource,
      ],
    );
    target.searchParams.set('code', code);
  }
  sendJson(ctx.res, 200, { location: target.href });
}

async function applications(ctx: Context) {
  const { user } = await requireSession(ctx);
  const db = ctx.stores.mysql;
  if (!db) return sendJson(ctx.res, 200, { apps: [] });
  if (ctx.method === 'POST') {
    const body = (await readJsonBody(ctx.req)) as { id?: string } | null;
    if (typeof body?.id !== 'string') throw invalid();
    await db.execute('UPDATE oauth_grants SET revoked_at=? WHERE id=? AND user_id=?', [
      new Date(ctx.now),
      body.id,
      user.id,
    ]);
  }
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT id,client_id,redirect_uri,scope,spaces,created_at,last_used,expires_at,resource,code_hash IS NOT NULL AS pending
    FROM oauth_grants WHERE user_id=? AND revoked_at IS NULL AND expires_at>? ORDER BY created_at DESC,id`,
    [user.id, new Date(ctx.now)],
  );
  const available = new Map((await spaces(db, user.id)).map((s) => [s.id, s.name]));
  const base = issuer(ctx);
  sendJson(ctx.res, 200, {
    apps: rows.map((r) => {
      const client = clientFor(ctx, r.client_id);
      const resource = r.resource ?? base + apiPath;
      const requested = r.scope.split(' ');
      const enabled =
        client &&
        client.redirect === r.redirect_uri &&
        [base + apiPath, base + '/mcp'].includes(resource) &&
        clientAllows(client, resource, requested);
      return {
        id: r.id,
        clientId: r.client_id,
        status: !enabled ? 'blocked' : r.pending ? 'pending' : 'active',
        name: client?.name ?? r.client_id,
        resource,
        launch: enabled ? client.launch : undefined,
        scopes: requested,
        spaces: r.spaces.map((id: string) => available.get(id) ?? '已失去访问权限'),
        created: r.created_at,
        last: r.last_used,
        expires: r.expires_at,
      };
    }),
  });
}

async function token(ctx: Context) {
  const db = ctx.stores.mysql;
  const fail = (error: string) => sendJson(ctx.res, 400, { error });
  if (!ctx.limiter.consume('oauth:' + ctx.clientIp, { limit: 100, windowMs: 60000 }, ctx.now).allowed)
    throw errors.rateLimited(60);
  if (!db || ctx.req.headers['content-type']?.split(';')[0]?.trim() !== 'application/x-www-form-urlencoded')
    return fail('invalid_request');
  const p = new URLSearchParams((await readBytes(ctx.req, 8192)).toString());
  if (!unique(p)) return fail('invalid_request');
  const client = clientFor(ctx, p.get('client_id') ?? '');
  if (!client || ctx.req.headers.authorization || p.has('client_secret')) return fail('invalid_client');
  const now = new Date(ctx.now);
  if (ctx.url.pathname === tokenPaths[1]) {
    if (!p.get('token')) return fail('invalid_request');
    const digest = hash(p.get('token')!);
    await db.execute(
      `UPDATE oauth_grants SET revoked_at=? WHERE client_id=? AND
      (access_hash=? OR id IN (SELECT grant_id FROM oauth_refresh WHERE digest=?))`,
      [now, client.id, digest, digest],
    );
    return sendJson(ctx.res, 200, {});
  }
  const refresh = p.get('grant_type') === 'refresh_token';
  if (!refresh && p.get('grant_type') !== 'authorization_code') return fail('unsupported_grant_type');
  const secret = p.get(refresh ? 'refresh_token' : 'code');
  const resource = resourceFor(ctx, p);
  if (!secret) return fail('invalid_request');
  if (!resource) return fail('invalid_target');
  const digest = hash(secret);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    // All rotations serialize on the grant. Read spent status only after acquiring the lock.
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT g.* FROM oauth_grants g JOIN users u ON u.id=g.user_id
      WHERE ${refresh ? 'g.id=(SELECT grant_id FROM oauth_refresh WHERE digest=?)' : 'g.code_hash=?'}
      AND g.client_id=? AND g.redirect_uri=? AND g.revoked_at IS NULL AND g.expires_at>? AND u.status='active' FOR UPDATE`,
      [digest, client.id, client.redirect, now],
    );
    const grant = rows[0];
    const reject = async (error = 'invalid_grant') => {
      await conn.rollback();
      fail(error);
    };
    if (!grant || !clientAllows(client, resource, grant.scope.split(' '))) return await reject();
    if ((grant.resource ?? issuer(ctx) + apiPath) !== resource) return await reject('invalid_target');
    if (refresh) {
      const [tokens] = await conn.execute<RowDataPacket[]>(
        'SELECT spent FROM oauth_refresh WHERE digest=? FOR UPDATE',
        [digest],
      );
      if (tokens[0]?.spent) {
        await conn.execute('UPDATE oauth_grants SET revoked_at=? WHERE id=?', [now, grant.id]);
        await conn.commit();
        return fail('invalid_grant');
      }
      await conn.execute('UPDATE oauth_refresh SET spent=1 WHERE digest=?', [digest]);
    } else {
      const verifier = p.get('code_verifier') ?? '';
      if (
        p.get('redirect_uri') !== client.redirect ||
        !/^[\w.~-]{43,128}$/.test(verifier) ||
        createHash('sha256').update(verifier).digest('base64url') !== grant.challenge
      )
        return await reject();
    }
    if (p.has('scope') && p.get('scope') !== grant.scope) return await reject('invalid_scope');
    const access = random(),
      next = random();
    const expires = refresh ? grant.expires_at : new Date(ctx.now + 30 * 86400000);
    const until = new Date(Math.min(ctx.now + accessSeconds * 1000, expires.getTime()));
    await conn.execute('INSERT INTO oauth_refresh (digest,grant_id) VALUES (?,?)', [hash(next), grant.id]);
    await conn.execute(
      `UPDATE oauth_grants SET code_hash=NULL,access_hash=?,access_until=?,expires_at=? WHERE id=?`,
      [hash(access), until, expires, grant.id],
    );
    await conn.commit();
    sendJson(ctx.res, 200, {
      access_token: access,
      refresh_token: next,
      token_type: 'Bearer',
      scope: grant.scope,
      expires_in: Math.floor((until.getTime() - ctx.now) / 1000),
    });
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

export async function authorize(
  ctx: Context,
  scope?: string,
  operation: ReadPath | 'authorize' = 'authorize',
) {
  const target = ctx.url.pathname === '/mcp' ? '/mcp' : apiPath;
  const db = ctx.stores.mysql;
  const bearer = /^Bearer ([\w-]{43})$/i.exec(ctx.req.headers.authorization ?? '')?.[1];
  const now = new Date(ctx.now);
  const [grant] =
    db && bearer
      ? (
          await db.execute<RowDataPacket[]>(
            `SELECT g.id,g.client_id,g.redirect_uri,g.user_id,g.scope,g.spaces,g.last_used,g.resource FROM oauth_grants g
    JOIN users u ON u.id=g.user_id WHERE access_hash=? AND access_until>? AND revoked_at IS NULL AND u.status='active'`,
            [hash(bearer), now],
          )
        )[0]
      : [];
  const client = grant && clientFor(ctx, grant.client_id);
  if (
    !db ||
    !grant ||
    !client ||
    client.redirect !== grant.redirect_uri ||
    !clientAllows(client, issuer(ctx) + target, grant.scope.split(' ')) ||
    (grant.resource ?? issuer(ctx) + apiPath) !== issuer(ctx) + target
  ) {
    ctx.res.setHeader(
      'WWW-Authenticate',
      `Bearer resource_metadata="${issuer(ctx)}/.well-known/oauth-protected-resource${target}"`,
    );
    throw errors.unauthenticated();
  }
  const granted = new Set<string>(grant.scope.split(' '));
  ctx.actor = grant.user_id;
  const identity: ReaderIdentity = {
    user: String(grant.user_id),
    client: client.id,
    service: target === '/mcp' ? 'mcp' : 'api',
  };
  const denied = (status: number) => writeLog(readerEvent(identity, operation, status, ctx.params.id));
  const rate = ctx.limiter.consume('open:' + grant.id, { limit: 240, windowMs: 60000 }, ctx.now);
  if (!rate.allowed) {
    denied(429);
    throw errors.rateLimited(rate.retryAfterSeconds);
  }
  if (scope && !granted.has(scope)) {
    denied(403);
    ctx.res.setHeader('WWW-Authenticate', `Bearer error="insufficient_scope", scope="${scope}"`);
    sendJson(ctx.res, 403, { error: 'insufficient_scope', scope });
    return;
  }
  const [permissions, current] = await Promise.all([policy(ctx, grant.user_id), spaces(db, grant.user_id)]);
  if (permissions.denied.includes('read')) denied(403);
  check(permissions, 'read');
  const ids = new Set<string>(grant.spaces);
  const available = current.filter((s) => ids.has(s.id));
  if (!grant.last_used || ctx.now - grant.last_used.getTime() >= 60000) {
    await db.execute(
      'UPDATE oauth_grants SET last_used=? WHERE id=? AND (last_used IS NULL OR last_used<?)',
      [now, grant.id, now],
    );
  }
  return {
    db,
    ...identity,
    spaces: available,
    permissions,
    granted,
    base: issuer(ctx),
    cancelled: () => ctx.res.destroyed,
  };
}

export const oauthRoutes = [
  ...[
    '/.well-known/oauth-authorization-server',
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/api/open/v1',
    '/.well-known/oauth-protected-resource/mcp',
  ].map((pathname) => ({ pathname, method: 'GET', handler: discovery })),
  ...tokenPaths.map((pathname) => ({ pathname, method: 'POST', handler: token })),
  ...['GET', 'POST'].flatMap((method) => [
    { method, pathname: '/api/oauth/consent', handler: consent },
    { method, pathname: '/api/oauth/apps', handler: applications },
  ]),
];
