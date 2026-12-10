/**
 * 顺序执行 infra/migrations/*.sql（按文件名排序，每个文件一个事务）。
 * 用法：DATABASE_URL=postgres://... npm run migrate
 */

import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';

const MIGRATIONS_DIR = new URL('../../../../infra/migrations/', import.meta.url);

export async function runMigrations(connectionString: string, migrationsDir: URL = MIGRATIONS_DIR): Promise<string[]> {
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

const databaseUrl = process.env.DATABASE_URL;
if (databaseUrl === undefined || databaseUrl.trim().length === 0) {
  console.error('[migrate] 需要 DATABASE_URL，例如 DATABASE_URL=postgres://user:pass@127.0.0.1:5432/ragdoc npm run migrate');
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
