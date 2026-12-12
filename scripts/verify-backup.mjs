import { spawn, execFileSync } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { createGunzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const latest = (await readdir('backups'))
  .filter((name) => /^ragdoc-.*\.sql\.gz$/.test(name))
  .sort()
  .at(-1);
if (!latest) throw Error('请先执行 npm run db:backup');
const name = 'ragdoc-restore-' + randomBytes(6).toString('hex');
const docker = (...args) =>
  execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const mysql = [
  'exec',
  '-i',
  name,
  'sh',
  '-c',
  'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql -u"$MYSQL_USER" "$MYSQL_DATABASE" "$@"',
  'mysql',
];
docker(
  'run',
  '--rm',
  '-d',
  '--network',
  'none',
  '--name',
  name,
  '-e',
  'MYSQL_DATABASE=ragdoc',
  '-e',
  'MYSQL_USER=verify',
  '-e',
  'MYSQL_PASSWORD=' + randomBytes(18).toString('hex'),
  '-e',
  'MYSQL_RANDOM_ROOT_PASSWORD=yes',
  'mysql:8.4',
);
try {
  let ready = false;
  for (let attempt = 0; attempt < 90; attempt++) {
    await delay(1000);
    try {
      docker(
        'exec',
        name,
        'sh',
        '-c',
        'MYSQL_PWD="$MYSQL_PASSWORD" mysql -h127.0.0.1 -u"$MYSQL_USER" ragdoc -e "SELECT 1"',
      );
      ready = true;
      break;
    } catch {
      /* 初始化中 */
    }
  }
  if (!ready) throw Error('临时实例未就绪');
  const restore = spawn('docker', mysql, { stdio: ['pipe', 'ignore', 'inherit'] });
  await Promise.all([
    new Promise((resolve, reject) => {
      restore.on('error', reject);
      restore.on('exit', (code) => (code === 0 ? resolve() : reject(Error('恢复失败'))));
    }),
    pipeline(createReadStream('backups/' + latest), createGunzip(), restore.stdin),
  ]);
  console.log(
    latest,
    docker(
      ...mysql,
      '-e',
      `SELECT (SELECT COUNT(*) FROM users) AS users,
    (SELECT COUNT(*) FROM notes) AS notes,(SELECT COUNT(*) FROM note_states) AS snapshots,
    (SELECT COUNT(*) FROM spaces) AS spaces,(SELECT COUNT(*) FROM schema_migrations) AS migrations`,
    ),
  );
} finally {
  docker('stop', name);
}
