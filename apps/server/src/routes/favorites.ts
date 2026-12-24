import type { RowDataPacket } from 'mysql2/promise';
import type { RequestContext } from '../http/context.ts';
import { readJsonBody, sendJson } from '../http/json.ts';
import { errors } from '../http/errors.ts';
import { requireSession } from './auth.ts';
import { policy, check } from '../security/access.ts';
import { audienceJoins, canRead } from '../store/visibility.ts';

const readable = `JOIN notes n ON n.id=k.note_id JOIN users v ON v.id=? ${audienceJoins}
  WHERE k.archived_at IS NULL AND n.archived_at IS NULL AND ${canRead}`;

export async function favorites(ctx: RequestContext) {
  const { user } = await requireSession(ctx);
  check(await policy(ctx, user.id), 'read');
  const db = ctx.stores.mysql;
  if (!db) throw errors.notFound('收藏');
  if (ctx.method === 'POST') {
    const body = await readJsonBody(ctx.req, 8192);
    if (!body || typeof body !== 'object') throw errors.validation('无效的收藏操作', []);
    const { id, starred, importIds } = body as Record<string, unknown>;
    const importing = Array.isArray(importIds);
    const ids = importing ? importIds : [id];
    if ((importing ? id !== undefined || starred !== undefined : importIds !== undefined || typeof starred !== 'boolean') ||
        !ids.length || ids.length > 100 || ids.some(key => typeof key !== 'string' || !/^[\da-f-]{36}$/i.test(key)))
      throw errors.validation('无效的收藏操作', []);

    // Keep explicit removals so importing an older device cannot restore them.
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.execute<RowDataPacket[]>(
        `SELECT k.id FROM knowledge_nodes k ${readable}
         AND k.id IN (${ids.map(() => '?').join(',')}) FOR UPDATE`, [user.id, ...ids]);
      if (!importing && !rows.length) throw errors.notFound('文档');
      if (rows.length) {
        const values = rows.map(() => '(?,?,?,TIMESTAMPADD(MICROSECOND,?,UTC_TIMESTAMP(3)))').join(',');
        await conn.execute(
          `INSERT INTO document_favorites(user_id,node_id,starred,changed_at) VALUES ${values}
           ON DUPLICATE KEY UPDATE ${importing ? 'starred=starred' : 'starred=?,changed_at=UTC_TIMESTAMP(3)'}`,
          [...rows.flatMap(row => [user.id, row.id, importing || starred, -1000 * ids.indexOf(row.id)]),
            ...(importing ? [] : [starred])]);
      }
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }
  }
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT f.node_id FROM document_favorites f JOIN knowledge_nodes k ON k.id=f.node_id ${readable}
     AND f.user_id=v.id AND f.starred=1 ORDER BY f.changed_at DESC,f.node_id`, [user.id]);
  sendJson(ctx.res, 200, { ids: rows.map(row => row.node_id) });
}
