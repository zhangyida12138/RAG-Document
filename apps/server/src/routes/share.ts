import { ERROR_CODES, referenceId } from '@ragdoc/contracts';
import type { RowDataPacket } from 'mysql2/promise';
import type { RequestContext } from '../http/context.ts';
import { HttpError, errors } from '../http/errors.ts';
import { readJsonBody, sendJson } from '../http/json.ts';
import { check, policy } from '../security/access.ts';
import { issueShareToken, SHARE_LINK_TTL_MS, verifyShareToken } from '../security/share-link.ts';
import { audienceJoins, canManage, published } from '../store/visibility.ts';
import { requireSession } from './auth.ts';

function noteNotFound(): HttpError {
  return new HttpError(404, ERROR_CODES.noteNotFound, '文档不存在');
}

function shareBaseUrl(ctx: RequestContext): string {
  const origin = ctx.req.headers.origin;
  if (typeof origin === 'string' && ctx.config.allowedOrigins.includes(origin)) return origin;
  const host = ctx.req.headers.host;
  if (typeof host === 'string' && host.length > 0) return `http://${host}`;
  return ctx.config.allowedOrigins[0] ?? '';
}

/** POST /api/share：body `{ noteId }`，返回 `{ token, url, expiresAt, expiresInSeconds }`。 */
export async function handleIssueShareLink(ctx: RequestContext): Promise<void> {
  const { user } = await requireSession(ctx);
  check(await policy(ctx, user.id), 'read', 'share');
  const payload = await readJsonBody(ctx.req, 4096);
  const raw = (payload as { noteId?: unknown } | null)?.noteId;
  const noteId = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!referenceId.test(noteId)) throw noteNotFound();

  if (ctx.stores.mysql) {
    const [rows] = await ctx.stores.mysql.execute<RowDataPacket[]>(
      `SELECT n.id, pub.published, pub.visible FROM notes n
       JOIN knowledge_nodes k ON k.note_id=n.id
       JOIN users v ON v.id=?
       ${audienceJoins}
       WHERE n.id=? AND ${canManage} AND n.archived_at IS NULL AND k.archived_at IS NULL
       LIMIT 1`,
      [user.id, noteId],
    );
    if (!rows[0]) throw noteNotFound();
    if (!rows[0].published || !rows[0].visible)
      throw errors.validation('请先发布文章并开启可见，再复制分享链接', []);
  } else throw errors.notFound('当前存储不支持多人共享');

  const { token, expiresAt } = issueShareToken(noteId, ctx.config.sessionSecret, ctx.now);
  const path = `/share/${token}`;
  const base = shareBaseUrl(ctx);
  sendJson(ctx.res, 200, {
    token,
    url: base ? `${base}${path}` : path,
    expiresAt: new Date(expiresAt).toISOString(),
    expiresInSeconds: Math.floor(SHARE_LINK_TTL_MS / 1000),
  });
}

// 只在登录账号上建立单篇阅读关系，已有编辑权限保持不变。
export async function handleClaimShare(ctx: RequestContext) {
  const { user } = await requireSession(ctx);
  check(await policy(ctx, user.id), 'read');
  const token = verifyShareToken(ctx.params.token ?? '', ctx.config.sessionSecret, ctx.now);
  if (!token.valid || !ctx.stores.mysql) throw noteNotFound();
  const db = await ctx.stores.mysql.getConnection();
  let spaceId: string | null = null;
  try {
    await db.beginTransaction();
    const [rows] = await db.execute<RowDataPacket[]>(
      `SELECT k.owner_id,k.space_id,sm.user_id AS member FROM notes n
       JOIN knowledge_nodes k ON k.note_id=n.id JOIN users v ON v.id=?
       ${audienceJoins}
       WHERE n.id=? AND n.archived_at IS NULL AND k.archived_at IS NULL AND ${published} FOR UPDATE`,
      [user.id,token.noteId]);
    const row = rows[0];
    if (!row) throw noteNotFound();
    if (row.owner_id !== user.id) {
      await db.execute(
        `INSERT INTO note_shares(note_id,user_id,access_role) VALUES(?,?,'reader')
         ON DUPLICATE KEY UPDATE access_role=access_role`, [token.noteId,user.id]);
    }
    if (row.member || row.owner_id === user.id) spaceId = row.space_id;
    await db.commit();
  } catch (error) {
    await db.rollback();
    throw error;
  } finally { db.release(); }
  sendJson(ctx.res, 200, { noteId: token.noteId, spaceId });
}
