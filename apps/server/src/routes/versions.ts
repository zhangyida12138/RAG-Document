import type { RowDataPacket } from 'mysql2/promise';
import { ERROR_CODES, referenceId } from '@ragdoc/contracts';
import type { RequestContext } from '../http/context.ts';
import { errors, HttpError } from '../http/errors.ts';
import { readJsonBody, sendJson } from '../http/json.ts';
import { restoreBody } from '../live.ts';
import { check, policy } from '../security/access.ts';
import { audienceJoins, canRead, role } from '../store/visibility.ts';
import { readVersion, saveVersion } from '../store/versions.ts';
import { requireSession } from './auth.ts';

export async function versions(ctx: RequestContext) {
  const { user } = await requireSession(ctx);
  const access = await policy(ctx, user.id);
  const write = ctx.method === 'POST';
  check(access, 'read');
  if (write) check(access, 'edit');
  const id = ctx.params.id ?? '';
  if (!ctx.stores.mysql || !referenceId.test(id)) throw errors.notFound('文档');
  const body = write ? await readJsonBody(ctx.req) as { seq?: number; side?: string; revision?: number } : null;
  const seq = write ? body?.seq : ctx.url.searchParams.has('seq') ? Number(ctx.url.searchParams.get('seq')) : null;
  if (seq !== null && (!seq || !Number.isSafeInteger(seq) || seq < 1)) throw errors.notFound('历史版本');
  if (write && (!seq || !body || !['before', 'after'].includes(body.side ?? '')))
    throw errors.validation('请选择要恢复的版本', []);
  const db = await ctx.stores.mysql.getConnection();
  let response: unknown;
  let update: Uint8Array | undefined;
  try {
    await db.beginTransaction();
    // 元数据列表不读取正文、快照或补丁。恢复时同时锁定权限、正文与协作版本。
    const [rows] = await db.execute<RowDataPacket[]>(
      `SELECT ${role} AS accessRole, v.display_name AS author, a.denied
       ${seq ? ',n.content,s.revision' : ''}${write ? ',s.snapshot' : ''}
       FROM notes n JOIN knowledge_nodes k ON k.note_id=n.id JOIN users v ON v.id=?
       LEFT JOIN user_access a ON a.user_id=v.id
       ${seq ? 'JOIN note_states s ON s.note_id=n.id' : ''}
       ${audienceJoins}
       WHERE n.id=? AND v.status='active' AND n.archived_at IS NULL AND k.archived_at IS NULL
       AND ${canRead} ${write ? 'FOR UPDATE' : ''}`, [user.id, id]);
    const row = rows[0];
    if (!row) throw errors.notFound('文档');
    const denied: string[] = user.id === ctx.config.adminUserId ? [] : row.denied ?? [];
    if (denied.includes('read') || (write && (denied.includes('edit') || !['owner', 'editor'].includes(row.accessRole))))
      throw new HttpError(403, ERROR_CODES.forbidden, '没有恢复版本的权限');
    if (!seq) {
      const [entries] = await db.execute<RowDataPacket[]>(
        `SELECT seq,author_id AS authorId,author_name AS author,
         TIMESTAMPDIFF(MICROSECOND,'1970-01-01 00:00:00',changed_at) DIV 1000 AS time,restored_from AS restoredFrom
         FROM note_versions WHERE note_id=? ORDER BY seq DESC LIMIT 100`, [id]);
      response = { entries };
    } else {
      const revision = Number(row.revision);
      if (write && body?.revision !== revision)
        throw new HttpError(409, ERROR_CODES.validationFailed, '正文已更新，请重新预览后再恢复');
      const pair = await readVersion(db, id, seq, row.content);
      response = { ...pair, revision };
      if (write) {
        const before = body?.side === 'before';
        const result = restoreBody(row.snapshot, before ? pair.before : pair.after, row.content, !denied.includes('board'));
        await saveVersion(db, id, user.id, row.author, row.content, result.content, before ? seq - 1 : seq);
        await db.execute('UPDATE note_states SET snapshot=?,revision=revision+1 WHERE note_id=?', [result.bytes, id]);
        await db.execute('UPDATE notes SET content=?,updated_at=UTC_TIMESTAMP(3) WHERE id=?', [result.content, id]);
        update = result.update;
        response = { revision: revision + 1 };
      }
    }
    await db.commit();
  } catch (error) {
    await db.rollback();
    throw error;
  } finally {
    db.release();
  }
  if (update) await ctx.broadcast?.(id, update);
  sendJson(ctx.res, 200, response);
}
