import { databaseUrl as resolveDatabaseUrl } from '../config.ts';
import { createConnection, type Connection, type RowDataPacket } from 'mysql2/promise';
import * as Y from 'yjs';
import { pageIcons } from '@ragdoc/contracts';

// Decode legacy snapshots once, in bounded batches, instead of on every list request.
async function backfillIcons(db: Connection) {
  let cursor = '';
  for (;;) {
    const [rows] = await db.execute<RowDataPacket[]>(
      "SELECT note_id,snapshot,revision FROM note_states WHERE note_id>? AND LOCATE('pageAppearance',snapshot)>0 ORDER BY note_id LIMIT 16",
      [cursor]);
    if (!rows.length) return;
    for (const row of rows) {
      cursor = row.note_id;
      const doc = new Y.Doc();
      Y.applyUpdate(doc, row.snapshot);
      const icon = doc.getMap<number>('pageAppearance').get('icon');
      doc.destroy();
      if (icon !== undefined && Number.isInteger(icon) && pageIcons[icon])
        await db.execute(
          `INSERT INTO note_icons(note_id,icon) SELECT note_id,? FROM note_states WHERE note_id=? AND revision=?
           ON DUPLICATE KEY UPDATE icon=?`, [icon, cursor, row.revision, icon]);
    }
  }
}
/**
 * MySQL 执行 infra/mysql 并记录版本，PostgreSQL 顺序执行 infra/migrations（每个文件一个事务）。
 * 用法：DATABASE_URL=postgres://... npm run migrate
 */

import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';

const MIGRATIONS_DIR = new URL('../../../../infra/migrations/', import.meta.url);

export async function runMigrations(
  connectionString: string,
  migrationsDir: URL = MIGRATIONS_DIR,
): Promise<string[]> {
  if (connectionString.startsWith('mysql://')) {
    const dir = new URL('../../../../infra/mysql/', import.meta.url);
    const db = await createConnection({ uri: connectionString, multipleStatements: true });
    const applied: string[] = [];
    try {
      await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (filename VARCHAR(255) PRIMARY KEY)');
      for (const file of (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort()) {
        const [rows] = await db.execute('SELECT filename FROM schema_migrations WHERE filename=?', [file]);
        if (Array.isArray(rows) && rows.length) continue;
        // MySQL DDL 隐式提交，各迁移需可重入。
        await db.query(await readFile(new URL(file, dir), 'utf8'));
        if (file === '0015_note_icons.sql') await backfillIcons(db);
        await db.execute('INSERT INTO schema_migrations VALUES (?)', [file]);
        applied.push(file);
      }
      return applied;
    } finally {
      await db.end();
    }
  }
  const entries = await readdir(fileURLToPath(migrationsDir));
  const files = entries.filter((name) => name.endsWith('.sql')).sort();
  const pool = new Pool({ connectionString });
  const applied: string[] = [];
  try {
    for (const file of files) {
      const sql = await readFile(fileURLToPath(new URL(file, migrationsDir)), 'utf8');
      const client = await pool.connect();
      try {
        await client.query('begin');
        await client.query(sql);
        await client.query('commit');
      } catch (error) {
        await client.query('rollback');
        throw new Error(`迁移 ${file} 失败：${error instanceof Error ? error.message : String(error)}`);
      } finally {
        client.release();
      }
      applied.push(file);
      console.log(`[migrate] 已应用 ${file}`);
    }
  } finally {
    await pool.end();
  }
  return applied;
}

const databaseUrl = resolveDatabaseUrl(process.env);
if (databaseUrl === undefined || databaseUrl.trim().length === 0) {
  console.error(
    '[migrate] 需要 DATABASE_URL，例如 DATABASE_URL=postgres://user:pass@127.0.0.1:5432/ragdoc npm run migrate',
  );
  process.exitCode = 1;
} else {
  try {
    const applied = await runMigrations(databaseUrl);
    console.log(`[migrate] 完成，共应用 ${applied.length} 个迁移文件`);
  } catch (error) {
    console.error('[migrate] 失败', error);
    process.exitCode = 1;
  }
}
