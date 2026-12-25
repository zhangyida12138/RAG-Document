import type { RequestContext } from '../http/context.ts';
import { readJsonBody, sendJson } from '../http/json.ts';
import { errors } from '../http/errors.ts';
import { requireSession } from './auth.ts';
import { policy, check } from '../security/access.ts';
import { canManage, canOrganize, audienceJoins, canRead, visibleSpaceId } from '../store/visibility.ts';
import type { RowDataPacket } from 'mysql2/promise';

export async function library(ctx: RequestContext) {
  const { user } = await requireSession(ctx);
  const db = ctx.stores.mysql;
  if (!db) throw errors.notFound('知识库');
  const access = await policy(ctx, user.id);
  check(access, 'read');
  if (ctx.method === 'POST') {
    const data = await readJsonBody(ctx.req, 2048);
    if (!data || typeof data !== 'object') throw errors.validation('无效的发布设置', []);
    const { id, published, visible, organization } = data as Record<string, unknown>;
    if (organization !== undefined) {
      if (typeof id !== 'string' || typeof organization !== 'string' ||
          !['pinned', 'filed', 'normal'].includes(organization) || published !== undefined || visible !== undefined)
        throw errors.validation('无效的文章操作', []);
      const conn = await db.getConnection();
      try {
        await conn.beginTransaction();
        const [rows] = await conn.execute<RowDataPacket[]>(
          `SELECT k.id FROM knowledge_nodes k JOIN users v ON v.id=?
           JOIN notes n ON n.id=k.note_id ${audienceJoins}
           WHERE k.id=? AND ${canOrganize} AND ${canRead}
           AND k.archived_at IS NULL AND n.archived_at IS NULL FOR UPDATE`, [user.id, id]);
        if (!rows.length) throw errors.notFound('文章');
        if (organization === 'normal') {
          await conn.execute('DELETE FROM article_organization WHERE user_id=? AND node_id=?', [user.id, id]);
        } else {
          await conn.execute(
            `INSERT INTO article_organization(user_id,node_id,state,changed_at) VALUES(?,?,?,UTC_TIMESTAMP(3))
             ON DUPLICATE KEY UPDATE state=?,changed_at=UTC_TIMESTAMP(3)`,
            [user.id, id, organization, organization],
          );
        }
        await conn.commit();
      } catch (error) {
        await conn.rollback();
        throw error;
      } finally {
        conn.release();
      }
      return sendJson(ctx.res, 200, { ok: true });
    }
    check(access, 'publish');
    if (typeof id !== 'string' || (typeof published !== 'boolean' && typeof visible !== 'boolean'))
      throw errors.validation('无效的发布设置', []);
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.execute<RowDataPacket[]>(
        `SELECT k.id FROM knowledge_nodes k JOIN users v ON v.id=?
    LEFT JOIN notes n ON n.id=k.note_id ${audienceJoins}
    WHERE k.id=? AND ${canManage} AND k.archived_at IS NULL AND n.archived_at IS NULL FOR UPDATE`,
        [user.id, id],
      );
      if (!rows.length) throw errors.notFound('节点');
      await conn.execute(
        'UPDATE publications SET published=COALESCE(?,published),visible=COALESCE(?,visible) WHERE node_id=?',
        [
          typeof published === 'boolean' ? published : null,
          typeof visible === 'boolean' ? visible : null,
          id,
        ],
      );
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }
    return sendJson(ctx.res, 200, { ok: true });
  }
  const [items] = await db.execute<RowDataPacket[]>(
    `SELECT k.id,(SELECT icon FROM note_icons WHERE note_id=n.id) AS icon,k.name,${visibleSpaceId} AS spaceId,
   IF(k.owner_id=v.id OR sm.user_id IS NOT NULL,k.parent_id,NULL) AS parentId,
   IF(k.owner_id=v.id OR sm.user_id IS NOT NULL,s.name,NULL) AS space,
   (pub.author_id<>v.id AND k.owner_id<>v.id) AS received,org.state AS organization,
   k.note_id IS NULL AS folder,n.content='ragdoc:canvas:1' AS board,n.title,pub.published,pub.visible,${canManage} AS mine
   FROM knowledge_nodes k JOIN users v ON v.id=? LEFT JOIN spaces s ON s.id=k.space_id LEFT JOIN notes n ON n.id=k.note_id
   ${audienceJoins}
   LEFT JOIN article_organization org ON org.node_id=k.id AND org.user_id=v.id
   WHERE ${canOrganize} AND ${canRead}
   AND k.archived_at IS NULL AND n.archived_at IS NULL
   ORDER BY (org.state='pinned') DESC,org.changed_at DESC,COALESCE(n.updated_at,k.created_at) DESC,k.id`,
    [user.id],
  );
  sendJson(ctx.res, 200, { items: items.map(row => ({
    ...row, mine: Boolean(row.mine), received: Boolean(row.received),
  })), ...access });
}
