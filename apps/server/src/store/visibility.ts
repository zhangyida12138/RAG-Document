import { NOTE_MAX_DEPTH } from '@ragdoc/contracts';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { errors } from '../http/errors.ts';

// Queries use k for the node and v for the authenticated viewer. A folder can
// narrow the audience. A document never grants access to its children.
const levels = Array.from({ length: NOTE_MAX_DEPTH }, (_, index) => index + 1);
export const audienceJoins = `
 JOIN publications pub ON pub.node_id=k.id
 LEFT JOIN note_shares m ON m.note_id=k.note_id AND m.user_id=v.id
 LEFT JOIN space_members sm ON sm.space_id=k.space_id AND sm.user_id=v.id
 ${levels
   .map(
     (i) => `LEFT JOIN knowledge_nodes k${i} ON k${i}.id=${i === 1 ? 'k' : 'k' + (i - 1)}.parent_id
 LEFT JOIN publications pub${i} ON pub${i}.node_id=k${i}.id AND k${i}.note_id IS NULL`,
   )
   .join('\n')}`;
export const canOrganize = `(pub.author_id=v.id OR k.owner_id=v.id OR m.user_id IS NOT NULL)`;
// A single-document grant belongs in the recipient's personal view, outside the team's tree.
export const visibleSpaceId = 'IF(k.owner_id=v.id OR sm.user_id IS NOT NULL,k.space_id,NULL)';
export const canManage = `(pub.author_id=v.id AND (k.owner_id=v.id OR sm.access_role='editor'))`;
export const published = `(pub.published=1 AND pub.visible=1
 ${levels.map(i => `AND (pub${i}.node_id IS NULL OR pub${i}.author_id=v.id OR (pub${i}.published=1 AND pub${i}.visible=1))`).join('\n')})`;
export const canRead = `(
 (k.owner_id=v.id OR sm.user_id IS NOT NULL OR (k.space_id IS NULL AND m.user_id IS NOT NULL) OR m.access_role='reader')
 AND (pub.author_id=v.id OR ${published}))`;
export const role = `IF(k.owner_id=v.id,'owner',COALESCE(sm.access_role,m.access_role))`;
export async function checkNode(db: PoolConnection, id: string, user: string) {
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT k.id FROM knowledge_nodes k JOIN users v ON v.id=? ${audienceJoins}
 WHERE k.id=? AND ${canRead} AND (k.owner_id=v.id OR sm.access_role='editor') FOR UPDATE`,
    [user, id],
  );
  if (!rows.length) throw errors.notFound('节点');
}
