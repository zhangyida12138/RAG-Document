import { checkNode } from '../store/visibility.ts';
import { policy, check } from '../security/access.ts';
import { randomUUID } from 'node:crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { ERROR_CODES, validateMoveNote, NOTE_TITLE_MAX_LENGTH } from '@ragdoc/contracts';
import type { RequestContext } from '../http/context.ts';
import { errors, HttpError } from '../http/errors.ts';
import { readJsonBody, sendJson } from '../http/json.ts';
import { insertNode, moveNode, treeOwner } from '../store/nodes.ts';
import { NoteTreeInvalidError } from '../store/types.ts';
import { requireSession } from './auth.ts';

export async function changeNode(ctx: RequestContext) {
  const { user } = await requireSession(ctx);
  const pool = ctx.stores.mysql;
  if (!pool) throw errors.notFound('MySQL');
  const payload = await readJsonBody(ctx.req, 4096);
  if (!payload || typeof payload !== 'object') throw errors.validation('节点参数无效', []);
  const { op, id, name, parentId } = payload as Record<string, unknown>;
  check(
    await policy(ctx, user.id),
    'read',
    op === 'create' ? 'folders' : op === 'archive' ? 'archive' : op === 'rename' ? 'rename' : 'move',
  );
  const space = ctx.url.searchParams.get('space');
  const label = typeof name === 'string' ? name.trim() : '';
  if ((op === 'create' || op === 'rename') && (!label || label.length > NOTE_TITLE_MAX_LENGTH))
    throw errors.validation('名称需为 1 至 200 个字符', []);
  const db = await pool.getConnection();
  try {
    await db.beginTransaction();
    const owner = await treeOwner(db, user.id, space);
    if (op === 'create') {
      if (parentId != null && (typeof parentId !== 'string' || !parentId))
        throw errors.validation('无效的上级目录', []);
      await insertNode(
        db,
        owner,
        space,
        randomUUID(),
        label,
        parentId ?? null,
        new Date(ctx.now),
        true,
        user.id,
      );
    } else {
      if (typeof id !== 'string') throw errors.notFound('节点');
      await checkNode(db, id, user.id);
      const [rows] = await db.execute<RowDataPacket[]>(
        `SELECT k.note_id FROM knowledge_nodes k LEFT JOIN notes n ON n.id=k.note_id
      WHERE k.id=? AND k.owner_id=? AND k.space_id <=> ? AND k.archived_at IS NULL AND n.archived_at IS NULL FOR UPDATE`,
        [id, owner, space],
      );
      const row = rows[0];
      if (!row) throw errors.notFound('节点');
      if (op === 'rename') await db.execute('UPDATE knowledge_nodes SET name=? WHERE id=?', [label, id]);
      else if (op === 'archive' && !row.note_id)
        await db.execute('UPDATE knowledge_nodes SET archived_at=UTC_TIMESTAMP(3) WHERE id=?', [id]);
      else if (op === 'move' && !row.note_id) {
        const move = validateMoveNote(payload);
        if (!move.ok) throw errors.validation('无法移动', move.errors);
        await moveNode(db, owner, space, {
          ...move.value,
          ownerId: user.id,
          id,
          updatedAt: new Date(ctx.now),
        });
      } else throw errors.validation('不支持的节点操作', []);
    }
    await db.commit();
    sendJson(ctx.res, 200, { ok: true });
  } catch (error) {
    await db.rollback();
    if (error instanceof NoteTreeInvalidError)
      throw new HttpError(400, ERROR_CODES.noteTreeInvalid, error.message);
    throw error;
  } finally {
    db.release();
  }
}
