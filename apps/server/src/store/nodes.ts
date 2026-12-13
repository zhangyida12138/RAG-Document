import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { checkNode } from './visibility.ts';
import { errors } from '../http/errors.ts';
import { planMove, type TreeEntry } from './tree.ts';
import type { MoveNoteInput } from './types.ts';

export async function treeOwner(db: PoolConnection, user: string, space: string | null) {
  let owner = user;
  if (space !== null) {
    const [rows] = await db.execute<RowDataPacket[]>(
      `SELECT s.owner_id AS owner FROM spaces s
      LEFT JOIN space_members m ON m.space_id=s.id AND m.user_id=?
      WHERE s.id=? AND (s.owner_id=? OR m.access_role='editor') FOR UPDATE`,
      [user, space, user],
    );
    if (!rows[0]) throw errors.notFound('空间');
    owner = rows[0].owner;
  }
  await db.execute('SELECT id FROM users WHERE id=? FOR UPDATE', [owner]);
  return owner;
}

async function tree(db: PoolConnection, owner: string, space: string | null) {
  const [rows] = await db.execute<(TreeEntry & RowDataPacket)[]>(
    `SELECT k.id,k.parent_id AS parentId,k.sort_order AS sortOrder,k.created_at AS createdAt,
    COALESCE(k.archived_at,n.archived_at) AS archivedAt FROM knowledge_nodes k
    LEFT JOIN notes n ON n.id=k.note_id WHERE k.owner_id=? AND k.space_id <=> ? FOR UPDATE`,
    [owner, space],
  );
  return rows;
}

export async function insertNode(
  db: PoolConnection,
  owner: string,
  space: string | null,
  id: string,
  name: string,
  parent: string | null,
  created: Date,
  folder = false,
  author = owner,
) {
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT COALESCE(MAX(sort_order),-1)+1 AS nextOrder FROM knowledge_nodes
    WHERE owner_id=? AND space_id <=> ? AND parent_id <=> ?`,
    [owner, space, parent],
  );
  if (parent) {
    const entries: TreeEntry[] = await tree(db, owner, space);
    entries.push({ id, parentId: null, sortOrder: 0, createdAt: created, archivedAt: null });
    planMove(entries, { ownerId: owner, id, parentId: parent, index: 100000, updatedAt: created });
    await checkNode(db, parent, author);
  }
  await db.execute(
    `INSERT INTO knowledge_nodes(id,note_id,owner_id,space_id,name,parent_id,sort_order,created_at)
    VALUES(?,?,?,?,?,?,?,?)`,
    [id, folder ? null : id, owner, space, name, parent, rows[0]!.nextOrder, created],
  );
  await db.execute('INSERT INTO publications(node_id,author_id,published) VALUES (?,?,?)', [
    id,
    author,
    folder,
  ]);
}

export async function moveNode(
  db: PoolConnection,
  owner: string,
  space: string | null,
  input: MoveNoteInput,
) {
  const rows = await tree(db, owner, space);
  const plan = planMove(rows, input);
  if (input.parentId) await checkNode(db, input.parentId, input.ownerId);
  if (!plan) throw errors.notFound('节点');
  for (const row of rows) {
    const order = plan.orders.get(row.id);
    if (order === undefined) continue;
    if (row.id === input.id || row.sortOrder !== order)
      await db.execute('UPDATE knowledge_nodes SET parent_id=?,sort_order=? WHERE id=?', [
        row.id === input.id ? input.parentId : row.parentId,
        order,
        row.id,
      ]);
  }
}
