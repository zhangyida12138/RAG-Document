import './local-env.mjs';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { databaseUrl } from '../apps/server/src/config.ts';
import { createMysqlStores } from '../apps/server/src/store/mysql.ts';
import { hashPassword } from '../apps/server/src/security/password.ts';

const stores = createMysqlStores(databaseUrl(process.env));
const email = 'local@example.com';
try {
  if (!(await stores.users.findByEmail(email))) {
    const password = randomBytes(16).toString('hex');
    const passwordHash = await hashPassword(password);
    writeFileSync('.env.login', 'EMAIL=' + email + '\nPASSWORD=' + password + '\n', {
      flag: 'wx',
      mode: 0o600,
    });
    await stores.users.create({ email, passwordHash, displayName: '本地开发' });
    console.log('本地开发账号已创建，登录信息请查看 .env.login');
  }
} finally {
  await stores.close();
}
