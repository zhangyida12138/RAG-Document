// 直接传输二进制流，避免 Windows PowerShell 重定向导致 SQL 文件编码改变。
import { spawn } from 'node:child_process';
import { mkdir, rename } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import './local-env.mjs';

await mkdir('backups', { recursive: true, mode: 0o700 });
const file = 'backups/ragdoc-' + new Date().toISOString().replace(/[:.]/g, '-') + '.sql.gz';
const dump = spawn(
  'docker',
  [
    'compose',
    'exec',
    '-T',
    'mysql',
    'sh',
    '-c',
    'MYSQL_PWD="$MYSQL_PASSWORD" exec mysqldump -u"$MYSQL_USER" --no-tablespaces --set-gtid-purged=OFF --single-transaction --quick --hex-blob --skip-lock-tables --skip-add-drop-table "$MYSQL_DATABASE"',
  ],
  { stdio: ['ignore', 'pipe', 'inherit'] },
);
const success = new Promise((resolve, reject) => {
  dump.on('error', reject);
  dump.on('exit', (code) => (code === 0 ? resolve() : reject(Error('备份失败，退出码 ' + code))));
});
await Promise.all([
  success,
  pipeline(dump.stdout, createGzip(), createWriteStream(file + '.partial', { flags: 'wx', mode: 0o600 })),
]);
await rename(file + '.partial', file);
console.log('备份已生成', file);
