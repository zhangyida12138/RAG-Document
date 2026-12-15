import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { databaseUrl } from '../../apps/server/src/config.ts';
import { createMysqlStores } from '../../apps/server/src/store/mysql.ts';
import { readVersion, saveVersion } from '../../apps/server/src/store/versions.ts';
import { hashPassword } from '../../apps/server/src/security/password.ts';

const uri = databaseUrl(process.env);
assert(!process.env.DATABASE_URL && uri?.startsWith('mysql://ragdoc:') && new URL(uri).hostname === '127.0.0.1');
const stores = createMysqlStores(uri);
const account = await stores.users.create({
  email: randomUUID() + '@example.com', displayName: '历史性能测试', passwordHash: await hashPassword(randomUUID()),
});
const db = await stores.mysql.getConnection();
const p95 = values => values.sort((a,b) => a-b)[Math.ceil(values.length * 0.95)-1].toFixed(2);
try {
  const seed = Array.from({ length: 100000 }, () => String.fromCharCode(0x4e00 + Math.floor(Math.random()*4000))).join('');
  const text = i => seed.slice(0,50000) + '修改' + i + '🌏' + seed.slice(50000);
  const note = await stores.notes.createNote({ownerId:account.id, title:'历史测试', content:text(0), createdAt:new Date()});
  const write = [], read = [];
  for (let i=1;i<=107;i++) {
    const before = text(i-1), after = text(i);
    await db.beginTransaction();
    const start = performance.now();
    await saveVersion(db,note.id,account.id,'历史测试',before,after);
    write.push(performance.now()-start);
    await db.commit();
  }
  const [[stats]] = await db.execute(
    'SELECT COUNT(*) AS total,COUNT(checkpoint) AS anchors,SUM(LENGTH(undo_delta)+IFNULL(LENGTH(checkpoint),0)) AS bytes FROM note_versions WHERE note_id=?',
    [note.id]);
  assert.equal(stats.total,100);
  assert.equal(stats.anchors,10);
  await assert.rejects(readVersion(db,note.id,7,text(107)));
  const current = text(107);
  for (let i=8;i<=107;i++) {
    const start = performance.now();
    const pair = await readVersion(db,note.id,i,current);
    read.push(performance.now()-start);
    assert.equal(pair.before,text(i-1));
    assert.equal(pair.after,text(i));
  }
  console.log({versions:stats.total,checkpoints:stats.anchors,storedBytes:Number(stats.bytes),
    plainBytes:100*Buffer.byteLength(current),writeP95ms:p95(write),readP95ms:p95(read)});
} finally {
  await db.rollback();
  await db.execute('DELETE FROM users WHERE id=?',[account.id]);
  db.release();
  await stores.close();
}
