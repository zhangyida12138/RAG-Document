import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createConnection } from 'mysql2/promise';
import { databaseUrl } from '../src/config.ts';
import { createMysqlStores } from '../src/store/mysql.ts';
import { EmailTakenError } from '../src/store/types.ts';

const uri = databaseUrl(process.env);
if (
  !uri?.startsWith('mysql://ragdoc:') ||
  new URL(uri).hostname !== '127.0.0.1' ||
  process.env.DATABASE_URL
) {
  throw new Error('仅在本地 Compose 实例上运行');
}
const db = await createConnection(uri);
const stores = createMysqlStores(uri);
const ids: string[] = [];
try {
  const account = { email: randomUUID() + '@example.com', passwordHash: 'test', displayName: '数据库测试' };
  const owner = await stores.users.create(account);
  ids.push(owner.id);
  await assert.rejects(stores.users.create(account), EmailTakenError);
  const other = await stores.users.create({ ...account, email: randomUUID() + '@example.com' });
  ids.push(other.id);
  const notes = stores.notes;
  const input = { ownerId: owner.id, title: '中文', content: '📝', createdAt: new Date() };
  const [a, b] = await Promise.all([notes.createNote(input), notes.createNote(input)]);
  assert.notEqual(a.sortOrder, b.sortOrder);
  assert.equal(await notes.findNoteById(other.id, a.id), undefined);
  assert.equal(
    await notes.updateNote({ ownerId: other.id, id: a.id, title: '越权', updatedAt: new Date() }),
    undefined,
  );
  const update = { ownerId: owner.id, id: a.id, updatedAt: input.createdAt };
  const edited = await notes.updateNote({ ...update, content: '保存✅' });
  assert(edited && edited.updatedAt > a.updatedAt && edited.title === input.title);
  const renamed = await notes.updateNote({ ...update, title: '独立标题' });
  assert.equal(renamed?.name, input.title);
  assert.equal(renamed?.title, '独立标题');
  await notes.moveNote({ ...update, parentId: b.id, index: 0 });
  await assert.rejects(notes.moveNote({ ...update, id: b.id, parentId: a.id, index: 0 }), {
    reason: 'cycle',
  });
  assert.equal((await notes.findNoteById(owner.id, a.id))?.parentId, b.id);
  await notes.archiveNote({ ownerId: owner.id, id: a.id, archivedAt: new Date() });
  assert.equal((await notes.listNotesByOwner(owner.id)).length, 1);
  const space = randomUUID();
  await db.execute('INSERT INTO spaces VALUES (?,?,?)', [space, owner.id, '隔离测试']);
  await db.execute('INSERT INTO space_members VALUES (?,?,?)', [space, other.id, 'editor']);
  const shared = await notes.createNote({ ...input, ownerId: other.id, spaceId: space });
  assert.equal(shared.ownerId, owner.id);
  assert.equal(await notes.updateNote({ ...update, id: shared.id, title: '草稿不可见' }), undefined);
  await db.execute('UPDATE publications SET published=1 WHERE node_id=?', [shared.id]);
  await assert.rejects(notes.moveNote({ ...update, id: shared.id, parentId: b.id, index: 0 }), {
    reason: 'parent-missing',
  });
  await assert.rejects(notes.createNote({ ...input, parentId: shared.id }), { reason: 'parent-missing' });
  assert.equal((await notes.listNotesByOwner(owner.id)).length, 2);
  await db.execute('INSERT INTO note_states VALUES(?,?,1)', [shared.id, Buffer.from([0, 0])]);
  await assert.rejects(
    notes.updateNote({ ...update, id: shared.id, ownerId: other.id, content: '旧版正文' }),
    { status: 400 },
  );
  await db.execute("UPDATE space_members SET access_role='reader' WHERE space_id=?", [space]);
  assert.equal(
    await notes.updateNote({ ...update, id: shared.id, ownerId: other.id, title: '不可写' }),
    undefined,
  );
  assert.equal(
    await notes.archiveNote({ id: shared.id, ownerId: other.id, archivedAt: new Date() }),
    undefined,
  );
  console.log('MySQL integration OK');
} finally {
  await stores.close();
  try {
    for (const id of ids) {
      await db.execute('UPDATE knowledge_nodes SET parent_id=NULL WHERE owner_id=?', [id]);
      await db.execute('UPDATE notes SET parent_id=NULL WHERE owner_id=?', [id]);
      await db.execute('DELETE FROM users WHERE id=?', [id]);
    }
  } finally {
    await db.end();
  }
}
