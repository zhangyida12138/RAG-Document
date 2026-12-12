import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';

const secret = () => randomBytes(32).toString('hex');
if (!existsSync('.env')) {
  writeFileSync(
    '.env',
    'MYSQL_PASSWORD=' + secret() + '\nMYSQL_PORT=3307\nSESSION_SECRET=' + secret() + '\n',
    {
      flag: 'wx',
      mode: 0o600,
    },
  );
}
process.loadEnvFile('.env');
if (process.env.DATABASE_URL || !process.env.MYSQL_PASSWORD) {
  throw new Error('本地 Compose 需要 .env 中设置 MYSQL_PASSWORD 且留空 DATABASE_URL。已有配置未更改。');
}
