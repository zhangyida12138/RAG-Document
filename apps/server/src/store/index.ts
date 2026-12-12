import { createMysqlStores } from './mysql.ts';
/** 按 DATABASE_URL 选择存储适配器；没有数据库时降级为内存实现。 */

import type { AppConfig } from '../config.ts';
import { createMemoryStores } from './memory.ts';
import { createPostgresStores } from './postgres.ts';
import type { Stores } from './types.ts';

export function createStores(config: Pick<AppConfig, 'databaseUrl'>): Stores {
  if (config.databaseUrl !== undefined && config.databaseUrl.length > 0) {
    if (config.databaseUrl.startsWith('mysql://')) return createMysqlStores(config.databaseUrl);
    return createPostgresStores(config.databaseUrl);
  }
  console.warn('[store] DATABASE_URL 未设置，使用内存存储（重启即丢失，仅限本地开发/测试）');
  return createMemoryStores();
}

export { createMemoryStores, createPostgresStores, createMysqlStores };
export type { Stores } from './types.ts';
