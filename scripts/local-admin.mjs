import './local-env.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { databaseUrl } from '../apps/server/src/config.ts';
import { createMysqlStores } from '../apps/server/src/store/mysql.ts';

const email = 'wei@admin.com';
const { LOCAL_ADMIN_HASH: passwordHash, ADMIN_USER_ID: configured, NODE_ENV } = process.env;
if (passwordHash && NODE_ENV !== 'production') {
  const stores = createMysqlStores(databaseUrl(process.env));
  try {
    const existing = await stores.users.findByEmail(email);
    if (existing) {
      if (existing.id !== configured) console.warn('同名账号已存在，未修改密码或权限。');
    } else {
      const env = readFileSync('.env', 'utf8');
      const managed = /^ADMIN_USER_ID=([\w-]+) # local-admin$/m;
      if (configured && (env.match(managed)?.[1] !== configured || await stores.users.findById(configured))) {
        console.warn('已有管理员配置，跳过本地超级管理员初始化。');
      } else {
        const user = await stores.users.create({ email, passwordHash, displayName: '超级管理员' });
        const line = 'ADMIN_USER_ID=' + user.id + ' # local-admin';
        writeFileSync('.env', managed.test(env) ? env.replace(managed, line) : env + '\n' + line + '\n');
        console.log('本地超级管理员已创建，请登录后修改初始密码。');
      }
    }
  } finally {
    await stores.close();
  }
}
