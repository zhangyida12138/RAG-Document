import type { RequestContext } from '../http/context.ts';
import { readJsonBody, sendJson } from '../http/json.ts';
import { errors } from '../http/errors.ts';
import { requireSession } from './auth.ts';
import { policy, check } from '../security/access.ts';
import { canManage, audienceJoins, canRead } from '../store/visibility.ts';
import type { RowDataPacket } from 'mysql2/promise';

export async function library(ctx: RequestContext) {
  const { user } = await requireSession(ctx);
  const db = ctx.stores.mysql;
  if (!db) throw errors.notFound('知识库');
  const access = await policy(ctx, user.id);
  check(access, 'read');
  if (ctx.method === 'POST') {
    check(access, 'publish');
    const data = await readJsonBody(ctx.req, 2048);
    if (!data || typeof data !== 'object') throw errors.validation('无效的发布设置', []);
    const { id, published, visible } = data as Record<string, unknown>;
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
  const [items] = await db.execute(
    `SELECT k.id,k.name,k.space_id AS spaceId,k.parent_id AS parentId, s.name AS space,
   k.note_id IS NULL AS folder,n.content='ragdoc:canvas:1' AS board,n.title,pub.published,pub.visible,${canManage} AS mine
   FROM knowledge_nodes k JOIN users v ON v.id=? LEFT JOIN spaces s ON s.id=k.space_id LEFT JOIN notes n ON n.id=k.note_id
   ${audienceJoins} WHERE (pub.author_id=v.id OR k.owner_id=v.id) AND ${canRead}
   AND k.archived_at IS NULL AND n.archived_at IS NULL ORDER BY COALESCE(n.updated_at,k.created_at) DESC,k.id`,
    [user.id],
  );
  sendJson(ctx.res, 200, { items, ...access });
}
